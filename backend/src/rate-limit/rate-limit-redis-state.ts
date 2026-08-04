/** Pure rate-limit window logic — kept in sync with `LUA_INCREMENT` in `redis-throttler.storage.ts`. */

export type RateLimitRedisState = {
  expiresAt: number;
  blockExpiresAt: number;
  isBlocked: boolean;
  totalHits: number;
};

export type RateLimitIncrementResult = {
  totalHits: number;
  timeToExpire: number;
  isBlocked: boolean;
  timeToBlockExpire: number;
};

function ceilSeconds(untilMs: number, now: number): number {
  return Math.ceil((untilMs - now) / 1000);
}

export function rateLimitRedisIncrement(
  previous: RateLimitRedisState | null,
  ttl: number,
  limit: number,
  blockDuration: number,
  now: number,
): { state: RateLimitRedisState; result: RateLimitIncrementResult } {
  let state: RateLimitRedisState = previous ?? {
    expiresAt: now + ttl,
    blockExpiresAt: 0,
    isBlocked: false,
    totalHits: 0,
  };

  let timeToExpire = ceilSeconds(state.expiresAt, now);
  if (timeToExpire <= 0) {
    state = {
      expiresAt: now + ttl,
      blockExpiresAt: 0,
      isBlocked: false,
      totalHits: 0,
    };
    timeToExpire = ceilSeconds(state.expiresAt, now);
  }

  if (!state.isBlocked) {
    state = { ...state, totalHits: state.totalHits + 1 };
  }

  if (state.totalHits > limit && !state.isBlocked) {
    state = {
      ...state,
      isBlocked: true,
      blockExpiresAt: now + blockDuration,
    };
  }

  let timeToBlockExpire = ceilSeconds(state.blockExpiresAt, now);
  if (timeToBlockExpire <= 0 && state.isBlocked) {
    state = {
      expiresAt: now + ttl,
      blockExpiresAt: 0,
      isBlocked: false,
      totalHits: 1,
    };
    timeToExpire = ceilSeconds(state.expiresAt, now);
    timeToBlockExpire = 0;
  }

  return {
    state,
    result: {
      totalHits: state.totalHits,
      timeToExpire,
      isBlocked: state.isBlocked,
      timeToBlockExpire,
    },
  };
}
