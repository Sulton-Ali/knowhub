import { type ErrorCode as ErrorCodeType } from '@knowhub/contracts';

/** Same duck-typed throw shape as every other module's `throw<Module>DomainError` — see
 * `notifications-domain.error.ts`/`badges-domain.error.ts` for the pattern this mirrors.
 * `ApiExceptionFilter` maps the `code` to its catalogue HTTP status; nothing here decides
 * that mapping. */
export function throwReportsDomainError(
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
