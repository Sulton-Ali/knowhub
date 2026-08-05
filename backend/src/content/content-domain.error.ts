import { ErrorCode, type ErrorCode as ErrorCodeType } from '@knowhub/contracts';

export function throwContentDomainError(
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

export function assertContentOwner(authorId: string, userId: string): void {
  if (authorId !== userId) {
    throwContentDomainError(ErrorCode.NOT_OWNER);
  }
}
