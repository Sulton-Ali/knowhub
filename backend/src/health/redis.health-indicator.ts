import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HealthIndicatorService } from '@nestjs/terminus';
import Redis from 'ioredis';

import type { Env } from '../config/env.schema';

@Injectable()
export class RedisHealthIndicator {
  constructor(
    private readonly health: HealthIndicatorService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async ping() {
    const check = this.health.check('redis');
    const url = this.config.get('REDIS_URL', { infer: true });
    const redis = new Redis(url, {
      connectTimeout: 3_000,
      maxRetriesPerRequest: 1,
      lazyConnect: true,
    });

    try {
      await redis.connect();
      await redis.ping();
      return check.up();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'redis_unreachable';
      return check.down({ message });
    } finally {
      redis.disconnect();
    }
  }
}
