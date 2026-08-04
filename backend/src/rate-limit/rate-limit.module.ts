import {
  Global,
  Inject,
  Module,
  type MiddlewareConsumer,
  type NestModule,
  type OnModuleDestroy,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { RequestMethod } from '@nestjs/common';
import Redis from 'ioredis';

import type { Env } from '../config/env.schema';
import { AppConfigModule } from '../config/app-config.module';
import { AuthRateLimitMiddleware } from './auth-rate-limit.middleware';
import { KnowHubThrottlerGuard } from './knowhub-throttler.guard';
import { RateLimitThrottlerOptionsFactory } from './rate-limit-throttler-options.factory';
import { RATE_LIMIT_REDIS } from './rate-limit-redis.constants';

export { RATE_LIMIT_REDIS } from './rate-limit-redis.constants';

@Global()
@Module({
  imports: [
    AppConfigModule,
    ThrottlerModule.forRootAsync({
      imports: [AppConfigModule],
      useClass: RateLimitThrottlerOptionsFactory,
    }),
  ],
  providers: [
    {
      provide: RATE_LIMIT_REDIS,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        new Redis(config.get('REDIS_URL', { infer: true }), {
          lazyConnect: true,
          maxRetriesPerRequest: 1,
        }),
    },
    AuthRateLimitMiddleware,
    KnowHubThrottlerGuard,
    {
      provide: APP_GUARD,
      useExisting: KnowHubThrottlerGuard,
    },
  ],
  exports: [AuthRateLimitMiddleware, ThrottlerModule, RATE_LIMIT_REDIS],
})
export class RateLimitModule implements NestModule, OnModuleDestroy {
  constructor(@Inject(RATE_LIMIT_REDIS) private readonly redis: Redis) {}

  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(AuthRateLimitMiddleware)
      .forRoutes({ path: 'auth/*path', method: RequestMethod.POST });
  }

  async onModuleDestroy(): Promise<void> {
    if (this.redis.status !== 'end') {
      await this.redis.quit();
    }
  }
}
