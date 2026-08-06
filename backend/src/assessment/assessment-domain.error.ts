import { ErrorCode, type ErrorCode as ErrorCodeType } from '@knowhub/contracts';

export function throwAssessmentDomainError(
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

export function assertBankOwner(ownerId: string, userId: string): void {
  if (ownerId !== userId) {
    throwAssessmentDomainError(ErrorCode.NOT_OWNER);
  }
}

export function assertTestOwner(authorId: string, userId: string): void {
  if (authorId !== userId) {
    throwAssessmentDomainError(ErrorCode.NOT_OWNER);
  }
}
