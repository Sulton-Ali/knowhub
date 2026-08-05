import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';

import type { Env } from '../config/env.schema';
import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { DbModule } from '../db/db.module';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';
import { BETTER_AUTH } from './auth.constants';
import { BetterAuthMiddleware } from './better-auth.middleware';
import { createBetterAuth } from './create-better-auth';
import { AuthzService } from './guards/authz.service';
import { KnowHubAuthGuard } from './guards/knowhub-auth.guard';

@Module({
  imports: [DbModule],
  providers: [
    BetterAuthMiddleware,
    AuthzService,
    KnowHubAuthGuard,
    {
      provide: APP_GUARD,
      useExisting: KnowHubAuthGuard,
    },
    {
      provide: BETTER_AUTH,
      inject: [DRIZZLE, ConfigService],
      useFactory: (dbClient: DbClient, config: ConfigService<Env, true>) =>
        createBetterAuth(dbClient.db, {
          betterAuthSecret: config.get('BETTER_AUTH_SECRET', { infer: true }),
          betterAuthUrl: config.get('BETTER_AUTH_URL', { infer: true }),
        }),
    },
  ],
  exports: [BETTER_AUTH, KnowHubAuthGuard, AuthzService],
})
export class AuthModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(BetterAuthMiddleware).forRoutes(...routesOutsideV1Prefix);
  }
}
