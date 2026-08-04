import type { ExecutionContext } from '@nestjs/common';

/** Matches `@nestjs/throttler` metadata key prefix (not exported from the package). */
const THROTTLER_LIMIT = 'THROTTLER:LIMIT';

export const NAMED_RATE_LIMIT_THROTTLERS = [
  'search',
  'attemptSubmit',
  'certificateVerify',
] as const;

export type NamedRateLimitThrottler = (typeof NAMED_RATE_LIMIT_THROTTLERS)[number];

export function hasNamedRateLimitOverride(
  context: ExecutionContext,
  throttlerName: string,
): boolean {
  const handler = context.getHandler();
  const classRef = context.getClass();
  for (const target of [handler, classRef]) {
    if (Reflect.getMetadata(THROTTLER_LIMIT + throttlerName, target) !== undefined) {
      return true;
    }
  }
  return false;
}

export function shouldSkipDefaultThrottler(context: ExecutionContext): boolean {
  return NAMED_RATE_LIMIT_THROTTLERS.some((name) => hasNamedRateLimitOverride(context, name));
}

export function shouldSkipNamedThrottler(
  context: ExecutionContext,
  throttlerName: NamedRateLimitThrottler,
): boolean {
  return !hasNamedRateLimitOverride(context, throttlerName);
}
