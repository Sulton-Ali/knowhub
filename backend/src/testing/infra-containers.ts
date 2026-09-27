import { join } from 'node:path';

import {
  GenericContainer,
  type StartedTestContainer,
  Wait,
  getContainerRuntimeClient,
} from 'testcontainers';

/** The dev Compose Postgres URL (`infra/.env.example` defaults) — kept for reference/tests. */
export const devComposeDatabaseUrl = 'postgresql://knowhub:knowhub@localhost:5432/knowhub';

/** Loopback hostnames a test's resolved config might carry — `URL#hostname` renders an
 * IPv6 literal with its brackets (`[::1]`), so both forms are listed. `host.docker.internal`
 * is how a container reaches the Docker host's own loopback interface (e.g. a Testcontainer
 * talking to a service published on the host), and `0.0.0.0` is Postgres's own default
 * `listen_addresses` — both resolve to the same machine as `localhost` for this purpose. */
const loopbackHostnames = new Set(['localhost', '0.0.0.0', '::1', '[::1]', 'host.docker.internal']);

/** Any `127.x.x.x` address is loopback (the whole `127.0.0.0/8` block, not just `127.0.0.1`). */
const loopback127Pattern = /^127(?:\.\d{1,3}){3}$/;

function isLoopbackHostname(hostname: string): boolean {
  return loopbackHostnames.has(hostname) || loopback127Pattern.test(hostname);
}

/**
 * Compose dev-stack fixed ports (`infra/.env.example`) keyed by the env var that carries
 * them. A Testcontainers service always publishes on a loopback host too — Docker maps
 * container ports back to `localhost`/`127.0.0.1` — but on a container-assigned port, never
 * one of these fixed ones. So "loopback host + this exact port" is what actually
 * distinguishes a real dev Compose connection from a Testcontainers one; the credentials,
 * database name, query string or scheme (`postgres://` vs `postgresql://`) can all vary
 * without changing which real service the URL points at.
 */
const devComposeServicePorts: Record<string, number> = {
  DATABASE_URL: 5432,
  REDIS_URL: 6379,
  MEILI_URL: 7700,
  S3_ENDPOINT: 9000,
};

/** `URL#port` is `''` when the URL omits it, meaning "the scheme's default port" — a
 * client (`pg`, `ioredis`, `fetch`) resolves that to one of these, not to nothing. */
const defaultPortsByProtocol: Record<string, number> = {
  'postgres:': 5432,
  'postgresql:': 5432,
  'redis:': 6379,
  'http:': 80,
  'https:': 443,
};

function isDevComposeUrl(url: string, port: number): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const urlPort =
    parsed.port === '' ? defaultPortsByProtocol[parsed.protocol] : Number(parsed.port);
  return isLoopbackHostname(parsed.hostname) && urlPort === port;
}

/**
 * Throws if `key`'s resolved value (`DATABASE_URL`, `REDIS_URL`, `MEILI_URL` or
 * `S3_ENDPOINT`) is a loopback URL on the matching dev Compose port — i.e. the developer's
 * real `pnpm dev:infra` service, not one Testcontainers started for this test run. Parses
 * the URL rather than comparing strings, so it still catches the dev service regardless of
 * credentials, database name, a trailing slash, a query string, or `postgres://` vs
 * `postgresql://`.
 */
export function assertNotDevComposeUrl(key: string, url: string | undefined): void {
  const port = devComposeServicePorts[key];
  if (port === undefined || url === undefined) {
    return;
  }
  if (isDevComposeUrl(url, port)) {
    throw new Error(
      `Refusing to use ${key}=${url} in a test: it targets the dev Compose stack's fixed ` +
        `port ${port} on a loopback host, not a Testcontainers-assigned one. Check that ` +
        "startInfraTestContainers()'s env reached the code that actually opens the " +
        'connection (e.g. NestJS ConfigService — merging into `process.env` is not enough, ' +
        'see IntegrationConfigModule) after validEnvFixture, not skipped.',
    );
  }
}

/** Runs {@link assertNotDevComposeUrl} for every known service URL key present in `env`. */
export function assertNoDevComposeServiceUrls(env: Record<string, unknown>): void {
  for (const key of Object.keys(devComposeServicePorts)) {
    const value = env[key];
    if (typeof value === 'string') {
      assertNotDevComposeUrl(key, value);
    }
  }
}

/** Throws if `url` is the dev Compose Postgres service (loopback host, port 5432). */
export function assertNotDevDatabaseUrl(url: string | undefined): void {
  assertNotDevComposeUrl('DATABASE_URL', url);
}

/** Docker images aligned with `infra/docker-compose.yml` service pins. */
export const infraContainerImages = {
  postgres: 'postgres:18.4-alpine',
  redis: 'redis:8.10-alpine',
  meilisearch: 'getmeili/meilisearch:v1.52.0',
  minio: 'pgsty/minio:RELEASE.2026-08-04T00-00-00Z',
} as const;

/**
 * Same file `docker-entrypoint-initdb.d` runs under Compose (`infra/docker-compose.yml`).
 * Copied into the container so Postgres runs it itself on first init — extensions and
 * `kh_unaccent()` stay defined in exactly one place.
 */
const postgresInitScriptPath = join(__dirname, '..', '..', '..', 'infra', 'postgres', 'init.sql');

const postgresCredentials = {
  user: 'knowhub',
  password: 'knowhub',
  database: 'knowhub',
} as const;

const minioCredentials = {
  user: 'knowhub',
  password: 'knowhub-dev-secret',
} as const;

/** Matches `validEnvFixture.MEILI_MASTER_KEY` — no override needed, only the port is dynamic. */
const meilisearchCredentials = {
  masterKey: 'knowhub-dev-master-key-min-16-bytes',
} as const;

export type InfraContainerEnv = {
  DATABASE_URL: string;
  REDIS_URL: string;
  MEILI_URL: string;
  S3_ENDPOINT: string;
  S3_ACCESS_KEY: string;
  S3_SECRET_KEY: string;
  MINIO_ROOT_USER: string;
  MINIO_ROOT_PASSWORD: string;
};

export type StartedInfraTestContainers = {
  /** Connection settings to merge into `process.env` (with `validEnvFixture` for the rest). */
  env: InfraContainerEnv;
  stop: () => Promise<void>;
};

/**
 * Boots ephemeral Postgres, Redis, Meilisearch and MinIO for integration tests.
 *
 * Merging `infra.env` into `process.env` is NOT enough on its own: `AppConfigModule`'s
 * `ConfigModule.forRoot({ envFilePath: ... })` reads `infra/.env`/`infra/.env.example` and
 * validates it the moment that module is instantiated, and `ConfigService#get` prefers
 * that validated snapshot over `process.env` from then on — so a suite that builds its
 * testing module with the plain `AppConfigModule` still resolves the dev Compose service
 * URLs no matter what `process.env` says.
 *
 * Any suite whose testing module goes through NestJS DI (i.e. calls `ConfigService#get`,
 * directly or through a service that injects it) MUST use
 * `.overrideModule(AppConfigModule).useModule(IntegrationConfigModule.register())`
 * (`../testing/integration-config.module`) — the ONE required pattern, not
 * `IntegrationConfigModule.register()` placed directly in `imports`. `overrideModule`
 * replaces every occurrence of `AppConfigModule` across the WHOLE compiled graph, including
 * ones pulled in transitively by another module the suite imports (e.g.
 * `CertificatesModule`/`RateLimitModule` both import `AppConfigModule` themselves); a plain
 * `imports: [IntegrationConfigModule.register(), ...]` only adds a second, separate
 * `ConfigModule` registration that a transitively-imported `AppConfigModule` can still win
 * over in the shared global-provider registration — which is exactly how
 * `certificate-render.integration.test.ts` kept resolving the dev Compose URLs even after
 * adding `IntegrationConfigModule.register()` to its `imports`. `IntegrationConfigModule`
 * itself also runs {@link assertNoDevComposeServiceUrls} against the actually-injected
 * `ConfigService` (see its own doc) as a second check that survives even if the override is
 * missing or a future NestJS version changes this resolution behaviour.
 *
 * A suite that never goes through Nest DI (plain `createDbClient(process
 * .env['DATABASE_URL'])`) only needs the `Object.assign` below.
 *
 * ```ts
 * import { validEnvFixture } from '../config/env.schema';
 * import { AppConfigModule } from '../config/app-config.module';
 * import { startInfraTestContainers } from '../testing/infra-containers';
 * import { IntegrationConfigModule } from '../testing/integration-config.module';
 *
 * const infra = await startInfraTestContainers();
 * Object.assign(process.env, validEnvFixture, infra.env);
 * const moduleRef = await Test.createTestingModule({
 *   imports: [AppConfigModule, YourModule],
 * })
 *   .overrideModule(AppConfigModule)
 *   .useModule(IntegrationConfigModule.register())
 *   .compile();
 * try {
 *   // … exercise code against real services …
 * } finally {
 *   await infra.stop();
 * }
 * ```
 */
export async function startInfraTestContainers(): Promise<StartedInfraTestContainers> {
  const postgresContainer = await new GenericContainer(infraContainerImages.postgres)
    .withEnvironment({
      POSTGRES_USER: postgresCredentials.user,
      POSTGRES_PASSWORD: postgresCredentials.password,
      POSTGRES_DB: postgresCredentials.database,
    })
    .withCopyFilesToContainer([
      { source: postgresInitScriptPath, target: '/docker-entrypoint-initdb.d/00-init.sql' },
    ])
    .withExposedPorts(5432)
    .withWaitStrategy(Wait.forLogMessage('database system is ready to accept connections', 2))
    .start();

  const redisContainer = await new GenericContainer(infraContainerImages.redis)
    .withExposedPorts(6379)
    .withWaitStrategy(Wait.forListeningPorts())
    .start();

  const meilisearchContainer = await new GenericContainer(infraContainerImages.meilisearch)
    .withEnvironment({
      MEILI_MASTER_KEY: meilisearchCredentials.masterKey,
      MEILI_NO_ANALYTICS: 'true',
    })
    .withExposedPorts(7700)
    .withWaitStrategy(Wait.forHttp('/health', 7700))
    .start();

  const minioContainer = await new GenericContainer(infraContainerImages.minio)
    .withCommand(['server', '/data'])
    .withEnvironment({
      MINIO_ROOT_USER: minioCredentials.user,
      MINIO_ROOT_PASSWORD: minioCredentials.password,
    })
    .withExposedPorts(9000)
    .withWaitStrategy(Wait.forHttp('/minio/health/live', 9000))
    .start();

  const containers: StartedTestContainer[] = [
    postgresContainer,
    redisContainer,
    meilisearchContainer,
    minioContainer,
  ];

  const host = postgresContainer.getHost();
  const postgresPort = postgresContainer.getMappedPort(5432);
  const redisPort = redisContainer.getMappedPort(6379);
  const meilisearchPort = meilisearchContainer.getMappedPort(7700);
  const minioPort = minioContainer.getMappedPort(9000);

  const env: InfraContainerEnv = {
    DATABASE_URL: `postgresql://${postgresCredentials.user}:${postgresCredentials.password}@${host}:${postgresPort}/${postgresCredentials.database}`,
    REDIS_URL: `redis://${host}:${redisPort}`,
    MEILI_URL: `http://${host}:${meilisearchPort}`,
    S3_ENDPOINT: `http://${host}:${minioPort}`,
    S3_ACCESS_KEY: minioCredentials.user,
    S3_SECRET_KEY: minioCredentials.password,
    MINIO_ROOT_USER: minioCredentials.user,
    MINIO_ROOT_PASSWORD: minioCredentials.password,
  };
  // Belt-and-suspenders: Testcontainers always assigns a dynamic port, so this should
  // never fire, but a Docker networking oddity that put a container on a fixed Compose
  // port must not go unnoticed.
  assertNoDevComposeServiceUrls(env);

  return {
    env,
    stop: async () => {
      await Promise.all(containers.map((container) => container.stop()));
    },
  };
}

/** Returns whether the local Docker (or compatible) runtime is reachable. */
export async function isContainerRuntimeAvailable(): Promise<boolean> {
  try {
    await getContainerRuntimeClient();
    return true;
  } catch {
    return false;
  }
}
