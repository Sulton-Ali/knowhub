import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import { ThrottlerStorageService, type ThrottlerModuleOptions } from '@nestjs/throttler';
import type Redis from 'ioredis';

import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import type { Env } from '../config/env.schema';
import { RATE_LIMIT_DEFAULT, RATE_LIMIT_NAMED, RATE_LIMIT_TTL_MS } from './rate-limit.constants';
import {
  resolveAuthenticatedUserId,
  resolveIpRateLimitTracker,
  type RateLimitAwareRequest,
} from './rate-limit-request';
import { RedisThrottlerStorage } from './redis-throttler.storage';
import { RATE_LIMIT_REDIS } from './rate-limit-redis.constants';
import { shouldSkipDefaultThrottler, shouldSkipNamedThrottler } from './rate-limit-throttler-skip';

@Injectable()
export class RateLimitThrottlerOptionsFactory {
  constructor(
    private readonly config: ConfigService<Env, true>,
    @Inject(RATE_LIMIT_REDIS) private readonly redis: Redis,
    private readonly moduleRef: ModuleRef,
  ) {}

  createThrottlerOptions(): ThrottlerModuleOptions {
    const nodeEnv = this.config.get('NODE_ENV', { infer: true });
    const useInMemory = nodeEnv === 'test' || process.env['VITEST'] === 'true';
    const storage = useInMemory
      ? new ThrottlerStorageService()
      : new RedisThrottlerStorage(this.redis);

    return {
      storage,
      setHeaders: false,
      throttlers: [
        {
          name: 'default',
          ttl: RATE_LIMIT_TTL_MS.oneMinute,
          limit: async (context) => {
            const req = context.switchToHttp().getRequest<RateLimitAwareRequest>();
            const auth = this.resolveAuth();
            const userId = await resolveAuthenticatedUserId(req, auth);
            return userId
              ? RATE_LIMIT_DEFAULT.authenticatedPerMinute
              : RATE_LIMIT_DEFAULT.anonymousPerMinute;
          },
          skipIf: shouldSkipDefaultThrottler,
        },
        {
          name: 'search',
          ttl: RATE_LIMIT_TTL_MS.oneMinute,
          limit: RATE_LIMIT_NAMED.searchPerMinute,
          skipIf: (context) => shouldSkipNamedThrottler(context, 'search'),
        },
        {
          name: 'attemptSubmit',
          ttl: RATE_LIMIT_TTL_MS.oneMinute,
          limit: RATE_LIMIT_NAMED.attemptSubmitPerMinute,
          skipIf: (context) => shouldSkipNamedThrottler(context, 'attemptSubmit'),
        },
        {
          name: 'certificateVerify',
          ttl: RATE_LIMIT_TTL_MS.oneMinute,
          limit: RATE_LIMIT_NAMED.certificateVerifyPerIpPerMinute,
          skipIf: (context) => shouldSkipNamedThrottler(context, 'certificateVerify'),
          getTracker: (req) =>
            Promise.resolve(resolveIpRateLimitTracker(req as RateLimitAwareRequest)),
        },
      ],
    };
  }

  private resolveAuth(): KnowHubAuth | undefined {
    try {
      return this.moduleRef.get<KnowHubAuth>(BETTER_AUTH, { strict: false });
    } catch {
      return undefined;
    }
  }
}
