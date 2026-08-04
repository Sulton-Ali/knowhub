import { applyDecorators } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';

import { RATE_LIMIT_NAMED, RATE_LIMIT_TTL_MS } from './rate-limit.constants';
import { resolveIpRateLimitTracker, type RateLimitAwareRequest } from './rate-limit-request';

/** GET /search — 30/min (`docs/05-API.md`). Uses the `search` throttler, not `default`. */
export const ThrottleSearch = () =>
  applyDecorators(
    SkipThrottle({ default: true }),
    Throttle({
      search: {
        limit: RATE_LIMIT_NAMED.searchPerMinute,
        ttl: RATE_LIMIT_TTL_MS.oneMinute,
      },
    }),
  );

/** POST /attempts/{id}/submit — 10/min per user. */
export const ThrottleAttemptSubmit = () =>
  applyDecorators(
    SkipThrottle({ default: true }),
    Throttle({
      attemptSubmit: {
        limit: RATE_LIMIT_NAMED.attemptSubmitPerMinute,
        ttl: RATE_LIMIT_TTL_MS.oneMinute,
      },
    }),
  );

/** GET /certificates/verify/* — 60/min per IP. */
export const ThrottleCertificateVerify = () =>
  applyDecorators(
    SkipThrottle({ default: true }),
    Throttle({
      certificateVerify: {
        limit: RATE_LIMIT_NAMED.certificateVerifyPerIpPerMinute,
        ttl: RATE_LIMIT_TTL_MS.oneMinute,
        getTracker: (req) =>
          Promise.resolve(resolveIpRateLimitTracker(req as RateLimitAwareRequest)),
      },
    }),
  );
