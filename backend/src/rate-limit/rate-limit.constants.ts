/** Window and limit values from `docs/05-API.md` § Rate limits (`ttl` in ms for `@nestjs/throttler`). */

export const RATE_LIMIT_TTL_MS = {
  oneMinute: 60_000,
  fifteenMinutes: 15 * 60_000,
  oneHour: 60 * 60_000,
} as const;

export const RATE_LIMIT_DEFAULT = {
  authenticatedPerMinute: 120,
  anonymousPerMinute: 60,
} as const;

export const RATE_LIMIT_AUTH = {
  signInOrForgetPerIp: 5,
  signInOrForgetPerEmail: 5,
  signUpPerIp: 3,
  signInWindowMs: RATE_LIMIT_TTL_MS.fifteenMinutes,
  signUpWindowMs: RATE_LIMIT_TTL_MS.oneHour,
} as const;

/** Applied via `@Throttle({ default: … })` when those routes exist. */
export const RATE_LIMIT_NAMED = {
  attemptSubmitPerMinute: 10,
  searchPerMinute: 30,
  certificateVerifyPerIpPerMinute: 60,
} as const;

export const RATE_LIMIT_KEY_PREFIX = 'kh:rl';
