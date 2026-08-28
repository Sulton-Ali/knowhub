import type { ErrorCode as ErrorCodeType } from '@knowhub/contracts';

/** Same shape as every other module's `throw<Module>DomainError` (e.g.
 * `library-domain.error.ts`, `assessment-domain.error.ts`) — the generic
 * `ApiExceptionFilter` duck-types on `err.code`. */
export function throwScoringDomainError(
  code: ErrorCodeType,
  details?: Record<string, unknown>,
): never {
  const err = new Error(code) as Error & {
    code: ErrorCodeType;
    details?: Record<string, unknown>;
  };
  err.code = code;
  if (details !== undefined) {
    err.details = details;
  }
  throw err;
}
