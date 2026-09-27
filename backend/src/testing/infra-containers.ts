import { join } from 'node:path';

import {
  GenericContainer,
  type StartedTestContainer,
  Wait,
  getContainerRuntimeClient,
} from 'testcontainers';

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
 * ```ts
 * import { validEnvFixture } from '../config/env.schema';
 * import { startInfraTestContainers } from '../testing/infra-containers';
 *
 * const infra = await startInfraTestContainers();
 * Object.assign(process.env, validEnvFixture, infra.env);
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
