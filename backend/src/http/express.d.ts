import type { LocaleCode } from '@knowhub/contracts';

declare global {
  namespace Express {
    interface Request {
      /** Resolved from `Accept-Language`; defaults to `uz`. */
      locale: LocaleCode;
      /** From `X-Request-Id` or generated per request. */
      requestId: string;
      /** Authenticated user id from `KnowHubAuthGuard` (better-auth session). */
      knowHubUserId?: string;
    }
  }
}

export {};
