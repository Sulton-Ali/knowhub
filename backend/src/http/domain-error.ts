import { HttpStatus } from '@nestjs/common';
import {
  DOCUMENTED_ERROR_CODES,
  ErrorCode,
  type ErrorCode as ErrorCodeType,
  apiErrorEnvelopeSchema,
  type ApiErrorEnvelope,
} from '@knowhub/contracts';

import { API_ERROR_MESSAGES } from './api-error-messages';

/** Duck-typed domain throws — every documented code except INTERNAL_ERROR (filter logs those). */
const DUCK_TYPED_DOMAIN_CODE_SET = new Set<string>(
  DOCUMENTED_ERROR_CODES.filter((code) => code !== ErrorCode.INTERNAL_ERROR),
);

/** HTTP status per docs/05-API.md § Error code catalogue — keep in sync with the doc table. */
export const ERROR_CODE_HTTP_STATUS: Record<ErrorCodeType, number> = {
  [ErrorCode.VALIDATION_FAILED]: HttpStatus.BAD_REQUEST,
  [ErrorCode.INVALID_RICH_TEXT]: HttpStatus.BAD_REQUEST,
  [ErrorCode.INVALID_VIDEO_URL]: HttpStatus.BAD_REQUEST,
  [ErrorCode.BADGE_NOT_MANUAL]: HttpStatus.BAD_REQUEST,
  [ErrorCode.BADGE_INACTIVE]: HttpStatus.BAD_REQUEST,
  [ErrorCode.UNAUTHENTICATED]: HttpStatus.UNAUTHORIZED,
  [ErrorCode.EMAIL_NOT_VERIFIED]: HttpStatus.FORBIDDEN,
  [ErrorCode.NOT_OWNER]: HttpStatus.FORBIDDEN,
  [ErrorCode.TEACHER_NOT_VERIFIED]: HttpStatus.FORBIDDEN,
  [ErrorCode.ACCOUNT_NOT_ACTIVE]: HttpStatus.FORBIDDEN,
  [ErrorCode.ACCESS_DENIED]: HttpStatus.FORBIDDEN,
  [ErrorCode.CANNOT_REVOKE_OWN_SUPER_ADMIN]: HttpStatus.FORBIDDEN,
  [ErrorCode.SELF_MODERATION_FORBIDDEN]: HttpStatus.FORBIDDEN,
  [ErrorCode.NOT_FOUND]: HttpStatus.NOT_FOUND,
  [ErrorCode.ATTEMPT_ALREADY_ACTIVE]: HttpStatus.CONFLICT,
  [ErrorCode.ATTEMPT_ALREADY_SUBMITTED]: HttpStatus.CONFLICT,
  [ErrorCode.ATTEMPT_NOT_IN_PROGRESS]: HttpStatus.CONFLICT,
  [ErrorCode.ATTEMPT_NOT_GRADED]: HttpStatus.CONFLICT,
  [ErrorCode.CERTIFICATE_NOT_RENDERED]: HttpStatus.CONFLICT,
  [ErrorCode.IDEMPOTENCY_KEY_REUSED]: HttpStatus.CONFLICT,
  [ErrorCode.DUPLICATE_LIBRARY_URL]: HttpStatus.CONFLICT,
  [ErrorCode.SLUG_TAKEN]: HttpStatus.CONFLICT,
  [ErrorCode.ALREADY_DECIDED]: HttpStatus.CONFLICT,
  [ErrorCode.REVISION_PENDING]: HttpStatus.CONFLICT,
  [ErrorCode.TEACHER_APPLICATION_ALREADY_PENDING]: HttpStatus.CONFLICT,
  [ErrorCode.TEACHER_ALREADY_VERIFIED]: HttpStatus.CONFLICT,
  [ErrorCode.TEACHER_APPLICANT_NOT_ACTIVE]: HttpStatus.CONFLICT,
  [ErrorCode.BADGE_IN_USE]: HttpStatus.CONFLICT,
  [ErrorCode.CANNOT_REMOVE_LAST_SUPER_ADMIN]: HttpStatus.CONFLICT,
  [ErrorCode.ATTEMPT_DEADLINE_PASSED]: HttpStatus.GONE,
  [ErrorCode.MAX_ATTEMPTS_REACHED]: HttpStatus.UNPROCESSABLE_ENTITY,
  [ErrorCode.TEST_NOT_AVAILABLE]: HttpStatus.UNPROCESSABLE_ENTITY,
  [ErrorCode.POOL_TOO_SMALL]: HttpStatus.UNPROCESSABLE_ENTITY,
  [ErrorCode.MISSING_TRANSLATION]: HttpStatus.UNPROCESSABLE_ENTITY,
  [ErrorCode.RATE_LIMITED]: HttpStatus.TOO_MANY_REQUESTS,
  [ErrorCode.INTERNAL_ERROR]: HttpStatus.INTERNAL_SERVER_ERROR,
};

function isDuckTypedDomainErrorCode(value: unknown): value is ErrorCodeType {
  return typeof value === 'string' && DUCK_TYPED_DOMAIN_CODE_SET.has(value);
}

/** Duck-type: any `Error` whose `code` is an intentional domain catalogue code. */
export function getDocumentedErrorCodeFromError(exception: unknown): ErrorCodeType | undefined {
  if (!(exception instanceof Error)) {
    return undefined;
  }
  const code = (exception as Error & { code?: unknown }).code;
  return isDuckTypedDomainErrorCode(code) ? code : undefined;
}

function extractDomainErrorDetails(exception: Error): Record<string, unknown> | undefined {
  const record = exception as Error & {
    path?: unknown;
    reason?: unknown;
    details?: unknown;
  };
  const details: Record<string, unknown> = {};

  if (typeof record.path === 'string') {
    details['path'] = record.path;
  }
  if (typeof record.reason === 'string') {
    details['reason'] = record.reason;
  }
  if (record.details && typeof record.details === 'object' && !Array.isArray(record.details)) {
    Object.assign(details, record.details as Record<string, unknown>);
  }

  return Object.keys(details).length > 0 ? details : undefined;
}

export function resolveDomainError(
  exception: Error,
  requestId: string | undefined,
): { status: number; body: ApiErrorEnvelope } | undefined {
  const code = getDocumentedErrorCodeFromError(exception);
  if (code === undefined) {
    return undefined;
  }

  const status = ERROR_CODE_HTTP_STATUS[code];
  const details = extractDomainErrorDetails(exception);

  const error: ApiErrorEnvelope['error'] = {
    code,
    message: API_ERROR_MESSAGES[code],
    ...(details !== undefined ? { details } : {}),
    ...(requestId !== undefined ? { requestId } : {}),
  };

  return {
    status,
    body: apiErrorEnvelopeSchema.parse({ error }),
  };
}
