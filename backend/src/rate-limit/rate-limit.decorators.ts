import { Throttle } from '@nestjs/throttler';

import { RATE_LIMIT_NAMED, RATE_LIMIT_TTL_MS } from './rate-limit.constants';

/** `GET /search` — 30/min (`docs/05-API.md`). */
export const ThrottleSearch = () =>
  Throttle({
    default: { limit: RATE_LIMIT_NAMED.searchPerMinute, ttl: RATE_LIMIT_TTL_MS.oneMinute },
  });

/** POST /attempts/{id}/submit — 10/min per user. */
export const ThrottleAttemptSubmit = () =>
  Throttle({
    default: {
      limit: RATE_LIMIT_NAMED.attemptSubmitPerMinute,
      ttl: RATE_LIMIT_TTL_MS.oneMinute,
    },
  });

/** `GET /certificates/verify/*` — 60/min per IP. */
export const ThrottleCertificateVerify = () =>
  Throttle({
    default: {
      limit: RATE_LIMIT_NAMED.certificateVerifyPerIpPerMinute,
      ttl: RATE_LIMIT_TTL_MS.oneMinute,
    },
  });
