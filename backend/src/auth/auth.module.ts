import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';

import type { Env } from '../config/env.schema';
import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { DbModule } from '../db/db.module';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';
import { NotificationsModule } from '../notifications/notifications.module';
import { UsersModule } from '../users/users.module';
import { UsersSignupProvisioningService } from '../users/users-signup-provisioning.service';
import { BETTER_AUTH } from './auth.constants';
import { AuthEmailQueueBridge } from './auth-email-queue.bridge';
import { BetterAuthMiddleware } from './better-auth.middleware';
import { createBetterAuth } from './create-better-auth';
import { AuthzService } from './guards/authz.service';
import { KnowHubAuthGuard } from './guards/knowhub-auth.guard';

@Module({
  imports: [DbModule, NotificationsModule, UsersModule],
  providers: [
    AuthEmailQueueBridge,
    BetterAuthMiddleware,
    AuthzService,
    KnowHubAuthGuard,
    {
      provide: APP_GUARD,
      useExisting: KnowHubAuthGuard,
    },
    {
      provide: BETTER_AUTH,
      inject: [DRIZZLE, ConfigService, AuthEmailQueueBridge, UsersSignupProvisioningService],
      useFactory: (
        dbClient: DbClient,
        config: ConfigService<Env, true>,
        emailQueue: AuthEmailQueueBridge,
        signupProvisioning: UsersSignupProvisioningService,
      ) =>
        createBetterAuth(
          dbClient.db,
          {
            betterAuthSecret: config.get('BETTER_AUTH_SECRET', { infer: true }),
            betterAuthUrl: config.get('BETTER_AUTH_URL', { infer: true }),
            nodeEnv: config.get('NODE_ENV', { infer: true }),
            accessTokenTtl: config.get('ACCESS_TOKEN_TTL', { infer: true }),
            refreshTokenTtl: config.get('REFRESH_TOKEN_TTL', { infer: true }),
            corsOrigins: config.get('CORS_ORIGINS', { infer: true }),
            mobileTrustedOrigins: config.get('MOBILE_TRUSTED_ORIGINS', { infer: true }),
          },
          {
            emailQueue,
            signupProvisioning,
          },
        ),
    },
  ],
  exports: [BETTER_AUTH, KnowHubAuthGuard, AuthzService, AuthEmailQueueBridge],
})
export class AuthModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(BetterAuthMiddleware).forRoutes(...routesOutsideV1Prefix);
  }
}
