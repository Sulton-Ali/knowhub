import { ErrorCode, type ErrorCode as ErrorCodeType } from '@knowhub/contracts';

export function throwLibraryDomainError(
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

export function assertLibraryOwner(submittedBy: string, userId: string): void {
  if (submittedBy !== userId) {
    throwLibraryDomainError(ErrorCode.NOT_OWNER);
  }
}
