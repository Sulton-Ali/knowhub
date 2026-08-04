import type Redis from 'ioredis';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { rateLimitRedisIncrement, type RateLimitRedisState } from './rate-limit-redis-state';
import { RedisThrottlerStorage } from './redis-throttler.storage';

function createMockRedis(store: Map<string, string>): Redis {
  return {
    script: async () => 'mock-sha',
    evalsha: async (
      _sha: string,
      _numKeys: number,
      key: string,
      ttl: string,
      limit: string,
      blockDuration: string,
      now: string,
    ) => {
      const raw = store.get(key);
      const previous: RateLimitRedisState | null = raw
        ? (JSON.parse(raw) as RateLimitRedisState)
        : null;
      const { state, result } = rateLimitRedisIncrement(
        previous,
        Number(ttl),
        Number(limit),
        Number(blockDuration),
        Number(now),
      );
      store.set(key, JSON.stringify(state));
      return JSON.stringify(result);
    },
  } as unknown as Redis;
}

describe('RedisThrottlerStorage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('resets hit counts after the TTL window when backed by Redis increment', async () => {
    const store = new Map<string, string>();
    const storage = new RedisThrottlerStorage(createMockRedis(store));
    const ttl = 60_000;
    const limit = 2;
    let now = 5_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);

    for (let i = 0; i < limit; i++) {
      await storage.increment('test:ip:1', ttl, limit, ttl, 'default');
      now += 1_000;
    }

    const blocked = await storage.increment('test:ip:1', ttl, limit, ttl, 'default');
    expect(blocked.isBlocked).toBe(true);

    now += ttl + 1;
    const afterWindow = await storage.increment('test:ip:1', ttl, limit, ttl, 'default');
    expect(afterWindow.isBlocked).toBe(false);
    expect(afterWindow.totalHits).toBe(1);
  });
});
