import { DynamicModule, Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { parseEnv } from '../config/env.schema';

/**
 * Nest config for Testcontainers integration tests.
 *
 * Ignores `infra/.env` so `Object.assign(process.env, validEnvFixture, infra.env)` in
 * `beforeAll` is the single source of truth. Must be registered via `register()` inside
 * `beforeAll` — not at file import time.
 */
@Global()
@Module({})
export class IntegrationConfigModule {
  static register(): DynamicModule {
    return {
      module: IntegrationConfigModule,
      global: true,
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          validate: (raw) => parseEnv(raw as Record<string, unknown>),
        }),
      ],
      exports: [ConfigModule],
    };
  }
}
