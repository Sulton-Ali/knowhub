import { ErrorCode, type ErrorCode as ErrorCodeType } from '@knowhub/contracts';

export function throwPathDomainError(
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

export function assertPathOwner(authorId: string, userId: string): void {
  if (authorId !== userId) {
    throwPathDomainError(ErrorCode.NOT_OWNER);
  }
}
