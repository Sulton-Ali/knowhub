import { ErrorCode, apiErrorEnvelopeSchema } from '@knowhub/contracts';
import type { Response } from 'express';

import { API_ERROR_MESSAGES } from '../http/api-error-messages';

export function sendRateLimitedResponse(
  res: Response,
  retryAfterSeconds: number,
  requestId?: string,
): void {
  const retryAfter = Math.max(1, Math.ceil(retryAfterSeconds));
  res.setHeader('Retry-After', String(retryAfter));
  const body = apiErrorEnvelopeSchema.parse({
    error: {
      code: ErrorCode.RATE_LIMITED,
      message: API_ERROR_MESSAGES[ErrorCode.RATE_LIMITED],
      ...(requestId !== undefined ? { requestId } : {}),
    },
  });
  res.status(429).json(body);
}
