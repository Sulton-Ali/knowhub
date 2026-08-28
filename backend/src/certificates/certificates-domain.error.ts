import { type ErrorCode as ErrorCodeType } from '@knowhub/contracts';

/** Transport-agnostic domain throw — duck-typed by `ApiExceptionFilter` (no Nest imports). */
export function throwCertificatesDomainError(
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
