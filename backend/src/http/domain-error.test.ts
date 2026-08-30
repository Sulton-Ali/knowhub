import { HttpStatus } from '@nestjs/common';
import { DOCUMENTED_ERROR_CODES, ErrorCode } from '@knowhub/contracts';
import { describe, expect, it } from 'vitest';

import {
  ERROR_CODE_HTTP_STATUS,
  getDocumentedErrorCodeFromError,
  resolveDomainError,
} from './domain-error';

/** HTTP column from docs/05-API.md § Error code catalogue (keep in sync with the doc). */
const API_DOC_CODE_HTTP: Record<(typeof DOCUMENTED_ERROR_CODES)[number], number> = {
  VALIDATION_FAILED: HttpStatus.BAD_REQUEST,
  INVALID_RICH_TEXT: HttpStatus.BAD_REQUEST,
  INVALID_VIDEO_URL: HttpStatus.BAD_REQUEST,
  BADGE_NOT_MANUAL: HttpStatus.BAD_REQUEST,
  BADGE_INACTIVE: HttpStatus.BAD_REQUEST,
  UNAUTHENTICATED: HttpStatus.UNAUTHORIZED,
  EMAIL_NOT_VERIFIED: HttpStatus.FORBIDDEN,
  NOT_OWNER: HttpStatus.FORBIDDEN,
  TEACHER_NOT_VERIFIED: HttpStatus.FORBIDDEN,
  ACCOUNT_NOT_ACTIVE: HttpStatus.FORBIDDEN,
  ACCESS_DENIED: HttpStatus.FORBIDDEN,
  CANNOT_REVOKE_OWN_SUPER_ADMIN: HttpStatus.FORBIDDEN,
  SELF_MODERATION_FORBIDDEN: HttpStatus.FORBIDDEN,
  NOT_FOUND: HttpStatus.NOT_FOUND,
  ATTEMPT_ALREADY_ACTIVE: HttpStatus.CONFLICT,
  ATTEMPT_ALREADY_SUBMITTED: HttpStatus.CONFLICT,
  ATTEMPT_NOT_IN_PROGRESS: HttpStatus.CONFLICT,
  ATTEMPT_NOT_GRADED: HttpStatus.CONFLICT,
  CERTIFICATE_NOT_RENDERED: HttpStatus.CONFLICT,
  IDEMPOTENCY_KEY_REUSED: HttpStatus.CONFLICT,
  DUPLICATE_LIBRARY_URL: HttpStatus.CONFLICT,
  SLUG_TAKEN: HttpStatus.CONFLICT,
  ALREADY_DECIDED: HttpStatus.CONFLICT,
  REVISION_PENDING: HttpStatus.CONFLICT,
  TEACHER_APPLICATION_ALREADY_PENDING: HttpStatus.CONFLICT,
  TEACHER_ALREADY_VERIFIED: HttpStatus.CONFLICT,
  TEACHER_APPLICANT_NOT_ACTIVE: HttpStatus.CONFLICT,
  BADGE_IN_USE: HttpStatus.CONFLICT,
  CANNOT_REMOVE_LAST_SUPER_ADMIN: HttpStatus.CONFLICT,
  ATTEMPT_DEADLINE_PASSED: HttpStatus.GONE,
  MAX_ATTEMPTS_REACHED: HttpStatus.UNPROCESSABLE_ENTITY,
  TEST_NOT_AVAILABLE: HttpStatus.UNPROCESSABLE_ENTITY,
  POOL_TOO_SMALL: HttpStatus.UNPROCESSABLE_ENTITY,
  MISSING_TRANSLATION: HttpStatus.UNPROCESSABLE_ENTITY,
  RATE_LIMITED: HttpStatus.TOO_MANY_REQUESTS,
  INTERNAL_ERROR: HttpStatus.INTERNAL_SERVER_ERROR,
};

describe('ERROR_CODE_HTTP_STATUS', () => {
  it('covers every documented ErrorCode with the catalogue HTTP status', () => {
    for (const code of DOCUMENTED_ERROR_CODES) {
      expect(ERROR_CODE_HTTP_STATUS[code]).toBe(API_DOC_CODE_HTTP[code]);
    }
  });
});

describe('getDocumentedErrorCodeFromError', () => {
  it('returns undefined for plain Error', () => {
    expect(getDocumentedErrorCodeFromError(new Error('x'))).toBeUndefined();
  });

  it('returns the code for duck-typed domain errors', () => {
    const err = new Error('internal detail') as Error & { code: string };
    err.code = ErrorCode.SLUG_TAKEN;
    expect(getDocumentedErrorCodeFromError(err)).toBe(ErrorCode.SLUG_TAKEN);
  });

  it('returns undefined for INTERNAL_ERROR so the filter logs the stack', () => {
    const err = new Error('db blew up') as Error & { code: string };
    err.code = ErrorCode.INTERNAL_ERROR;
    expect(getDocumentedErrorCodeFromError(err)).toBeUndefined();
  });
});

describe('resolveDomainError', () => {
  it('returns undefined for INTERNAL_ERROR duck-type', () => {
    const err = new Error('unexpected') as Error & { code: string };
    err.code = ErrorCode.INTERNAL_ERROR;
    expect(resolveDomainError(err, 'req-1')).toBeUndefined();
  });

  it('uses catalogue message and puts path/reason in details', () => {
    const err = new Error('disallowed node at body.content[0]: image') as Error & {
      code: string;
      path: string;
      reason: string;
    };
    err.code = ErrorCode.INVALID_RICH_TEXT;
    err.path = 'body.content[0]';
    err.reason = 'disallowed node: image';

    const resolved = resolveDomainError(err, 'req-1');
    expect(resolved?.status).toBe(400);
    expect(resolved?.body.error.code).toBe('INVALID_RICH_TEXT');
    expect(resolved?.body.error.message).toBe('Rich text contains a disallowed node or mark.');
    expect(resolved?.body.error.message).not.toContain('body.content');
    expect(resolved?.body.error.details).toEqual({
      path: 'body.content[0]',
      reason: 'disallowed node: image',
    });
    expect(resolved?.body.error.requestId).toBe('req-1');
  });
});
