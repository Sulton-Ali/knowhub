import { DynamicModule, Global, Module, type Provider } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';

import { parseEnv, type Env } from '../config/env.schema';
import { assertNoDevComposeServiceUrls } from './infra-containers';

/** Token for the eager, DI-resolved guard provider below — nothing injects it by name, it
 * only needs to exist so Nest instantiates its factory. */
const INTEGRATION_CONFIG_GUARD = Symbol('INTEGRATION_CONFIG_GUARD');

/**
 * Nest config for Testcontainers integration tests.
 *
 * Ignores `infra/.env` so `Object.assign(process.env, validEnvFixture, infra.env)` in
 * `beforeAll` is the single source of truth. Must be registered via `register()` inside
 * `beforeAll` — not at file import time.
 *
 * Every suite whose testing module resolves config through NestJS's `ConfigService` MUST
 * replace `AppConfigModule` with this using
 * `.overrideModule(AppConfigModule).useModule(IntegrationConfigModule.register())` — NOT
 * `IntegrationConfigModule.register()` placed directly in `imports`. `AppConfigModule`'s
 * `ConfigModule.forRoot({ envFilePath: ... })` reads and validates
 * `infra/.env`/`infra/.env.example` (the real dev Compose defaults) the moment it is
 * instantiated, and `ConfigService#get` prefers that validated snapshot over `process.env`
 * from then on — so `Object.assign(process.env, ..., infra.env)` in `beforeAll` is silently
 * ignored by anything reading `ConfigService`, however correctly it was called. Putting
 * `IntegrationConfigModule.register()` in `imports` alongside other modules is NOT enough to
 * stop this: if any of those other modules import `AppConfigModule` themselves — directly or
 * transitively — that second, separate `ConfigModule.forRoot()` registration can still win
 * the shared global-provider slot for `ConfigService`, and every consumer (including this
 * module's own `validate` callback below) ends up reading the dev Compose snapshot again.
 * This is exactly how `certificate-render.integration.test.ts` kept writing
 * `t8-poison-attempt-*` fixtures into the developer's real database even after gaining an
 * `IntegrationConfigModule.register()` import — `CertificatesModule` and `RateLimitModule`,
 * both already in its `imports`, import `AppConfigModule` on their own (see
 * `.claude/memory/knowhub-tests-pollute-dev-db.md`). Only `.overrideModule` replaces every
 * one of those occurrences across the whole compiled graph, leaving exactly one
 * `ConfigModule` in play.
 *
 * Two checks, for two different failure shapes:
 * - `validate` below runs `assertNoDevComposeServiceUrls` on THIS module's own parsed env —
 *   fails fast, right where a bad container URL would originate, but only proves this
 *   module's own snapshot is clean, not what a consumer elsewhere in the graph actually gets
 *   handed if something still shadows it.
 * - The `INTEGRATION_CONFIG_GUARD` provider below injects `ConfigService` the same way any
 *   real consumer would and re-checks its resolved `DATABASE_URL`/`REDIS_URL`/`MEILI_URL`
 *   /`S3_ENDPOINT` — this is the one that actually proves what the app resolves, because
 *   Nest's DI gives it whichever `ConfigService` binding won, exactly like every other
 *   provider in the graph. Providers are instantiated eagerly during `Test
 *   .createTestingModule(...).compile()` (no `app.init()` required), so this runs — and
 *   throws loudly — on every suite that uses this module, without each suite hand-writing
 *   its own assertion.
 */
@Global()
@Module({})
export class IntegrationConfigModule {
  static register(): DynamicModule {
    const guardProvider: Provider = {
      provide: INTEGRATION_CONFIG_GUARD,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        assertNoDevComposeServiceUrls({
          DATABASE_URL: config.get('DATABASE_URL', { infer: true }),
          REDIS_URL: config.get('REDIS_URL', { infer: true }),
          MEILI_URL: config.get('MEILI_URL', { infer: true }),
          S3_ENDPOINT: config.get('S3_ENDPOINT', { infer: true }),
        });
        return true;
      },
    };

    return {
      module: IntegrationConfigModule,
      global: true,
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          validate: (raw) => {
            const env: Env = parseEnv(raw as Record<string, unknown>);
            assertNoDevComposeServiceUrls(env as unknown as Record<string, unknown>);
            return env;
          },
        }),
      ],
      providers: [guardProvider],
      exports: [ConfigModule],
    };
  }
}
