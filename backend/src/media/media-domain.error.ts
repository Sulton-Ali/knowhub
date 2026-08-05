import { ErrorCode, type ErrorCode as ErrorCodeType } from '@knowhub/contracts';

export function throwMediaDomainError(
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

export function assertMediaOwner(ownerId: string, userId: string): void {
  if (ownerId !== userId) {
    throwMediaDomainError(ErrorCode.NOT_OWNER);
  }
}
