import { describe, expect, it } from 'vitest';

import { rateLimitRedisIncrement } from './rate-limit-redis-state';

describe('rateLimitRedisIncrement', () => {
  it('starts a fresh hit count when the window expires', () => {
    const ttl = 60_000;
    const limit = 3;
    let now = 1_000;
    let state = null;

    for (let i = 0; i < limit; i++) {
      ({ state } = rateLimitRedisIncrement(state, ttl, limit, ttl, now));
      now += 1_000;
    }
    expect(state?.totalHits).toBe(limit);

    now += ttl + 1;
    const afterWindow = rateLimitRedisIncrement(state, ttl, limit, ttl, now);
    expect(afterWindow.state.totalHits).toBe(1);
    expect(afterWindow.result.isBlocked).toBe(false);
  });

  it('does not carry hits from an expired window into the next', () => {
    const ttl = 10_000;
    const limit = 2;
    const now = 0;
    let state = null;

    ({ state } = rateLimitRedisIncrement(state, ttl, limit, ttl, now));
    ({ state } = rateLimitRedisIncrement(state, ttl, limit, ttl, now + 1));
    expect(state?.totalHits).toBe(2);

    const rolled = rateLimitRedisIncrement(state, ttl, limit, ttl, now + ttl + 1);
    expect(rolled.state.totalHits).toBe(1);
  });
});
