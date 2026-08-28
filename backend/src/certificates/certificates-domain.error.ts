import { ErrorCode, type ErrorCode as ErrorCodeType } from '@knowhub/contracts';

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

/**
 * `docs/05-API.md` § Authorization / Error code catalogue, `NOT_OWNER` row: "Authenticated,
 * right role, wrong owner". Same precedent as `library-domain.error.ts`'s
 * `assertLibraryOwner` — a teacher who is not the issuer is `NOT_OWNER`, not `ACCESS_DENIED`
 * (that code is reserved for lacking the role entirely).
 */
export function assertCertificateIssuer(issuedBy: string, userId: string): void {
  if (issuedBy !== userId) {
    throwCertificatesDomainError(ErrorCode.NOT_OWNER);
  }
}
