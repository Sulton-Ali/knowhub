import type { ThrottlerStorage } from '@nestjs/throttler';
import type Redis from 'ioredis';

import { RATE_LIMIT_KEY_PREFIX } from './rate-limit.constants';

type ThrottlerIncrementResult = {
  totalHits: number;
  timeToExpire: number;
  isBlocked: boolean;
  timeToBlockExpire: number;
};

const LUA_INCREMENT = `
local raw = redis.call('GET', KEYS[1])
local ttl = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local blockDuration = tonumber(ARGV[3])
local now = tonumber(ARGV[4])

local state
if raw then
  state = cjson.decode(raw)
else
  state = { expiresAt = now + ttl, blockExpiresAt = 0, isBlocked = false, totalHits = 0 }
end

local timeToExpire = math.ceil((state.expiresAt - now) / 1000)
if timeToExpire <= 0 then
  state = { expiresAt = now + ttl, blockExpiresAt = 0, isBlocked = false, totalHits = 0 }
  timeToExpire = math.ceil((state.expiresAt - now) / 1000)
end

if not state.isBlocked then
  state.totalHits = state.totalHits + 1
end

if state.totalHits > limit and not state.isBlocked then
  state.isBlocked = true
  state.blockExpiresAt = now + blockDuration
end

local timeToBlockExpire = math.ceil((state.blockExpiresAt - now) / 1000)
if timeToBlockExpire <= 0 and state.isBlocked then
  state.isBlocked = false
  state.blockExpiresAt = 0
  state.totalHits = 1
  state.expiresAt = now + ttl
  timeToExpire = math.ceil((state.expiresAt - now) / 1000)
  timeToBlockExpire = 0
end

local storageTtl = math.max(state.expiresAt - now, state.blockExpiresAt - now, ttl)
redis.call('SET', KEYS[1], cjson.encode(state), 'PX', storageTtl)

return cjson.encode({
  totalHits = state.totalHits,
  timeToExpire = timeToExpire,
  isBlocked = state.isBlocked,
  timeToBlockExpire = timeToBlockExpire
})
`;

export class RedisThrottlerStorage implements ThrottlerStorage {
  private readonly scriptSha: Promise<string>;

  constructor(private readonly redis: Redis) {
    this.scriptSha = this.redis.script('LOAD', LUA_INCREMENT).then((sha) => {
      if (typeof sha !== 'string') {
        throw new Error('Failed to load rate-limit Lua script');
      }
      return sha;
    });
  }

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerIncrementResult> {
    void throttlerName;
    const redisKey = `${RATE_LIMIT_KEY_PREFIX}:${key}`;
    const now = Date.now();
    const sha = await this.scriptSha;
    let raw: string | null;
    try {
      raw = (await this.redis.evalsha(
        sha,
        1,
        redisKey,
        String(ttl),
        String(limit),
        String(blockDuration),
        String(now),
      )) as string | null;
    } catch (error) {
      if (error instanceof Error && error.message.includes('NOSCRIPT')) {
        raw = (await this.redis.eval(
          LUA_INCREMENT,
          1,
          redisKey,
          String(ttl),
          String(limit),
          String(blockDuration),
          String(now),
        )) as string | null;
      } else {
        throw error;
      }
    }
    if (typeof raw !== 'string') {
      throw new Error('Unexpected rate-limit storage response');
    }
    const parsed = JSON.parse(raw) as ThrottlerIncrementResult;
    return {
      totalHits: parsed.totalHits,
      timeToExpire: parsed.timeToExpire,
      isBlocked: parsed.isBlocked,
      timeToBlockExpire: parsed.timeToBlockExpire,
    };
  }
}
