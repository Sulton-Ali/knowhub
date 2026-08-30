import { describe, expect, it } from 'vitest';

import { DOCUMENTED_ERROR_CODES, ErrorCode } from '../src/error-code.js';

/** Canonical list from docs/05-API.md § Error code catalogue (keep in sync with the doc). */
const API_DOC_ERROR_CODES = [
  'VALIDATION_FAILED',
  'INVALID_RICH_TEXT',
  'INVALID_VIDEO_URL',
  'BADGE_NOT_MANUAL',
  'BADGE_INACTIVE',
  'UNAUTHENTICATED',
  'EMAIL_NOT_VERIFIED',
  'NOT_OWNER',
  'TEACHER_NOT_VERIFIED',
  'ACCOUNT_NOT_ACTIVE',
  'ACCESS_DENIED',
  'CANNOT_REVOKE_OWN_SUPER_ADMIN',
  'SELF_MODERATION_FORBIDDEN',
  'NOT_FOUND',
  'ATTEMPT_ALREADY_ACTIVE',
  'ATTEMPT_ALREADY_SUBMITTED',
  'ATTEMPT_NOT_IN_PROGRESS',
  'ATTEMPT_NOT_GRADED',
  'CERTIFICATE_NOT_RENDERED',
  'IDEMPOTENCY_KEY_REUSED',
  'DUPLICATE_LIBRARY_URL',
  'SLUG_TAKEN',
  'ALREADY_DECIDED',
  'REVISION_PENDING',
  'TEACHER_APPLICATION_ALREADY_PENDING',
  'TEACHER_ALREADY_VERIFIED',
  'TEACHER_APPLICANT_NOT_ACTIVE',
  'BADGE_IN_USE',
  'CANNOT_REMOVE_LAST_SUPER_ADMIN',
  'ATTEMPT_DEADLINE_PASSED',
  'MAX_ATTEMPTS_REACHED',
  'TEST_NOT_AVAILABLE',
  'POOL_TOO_SMALL',
  'MISSING_TRANSLATION',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
] as const;

describe('ErrorCode catalogue', () => {
  it('matches every code documented in 05-API.md', () => {
    expect([...DOCUMENTED_ERROR_CODES]).toEqual([...API_DOC_ERROR_CODES]);
  });

  it('ErrorCode const object covers every documented code', () => {
    const fromConst = Object.values(ErrorCode);
    expect(fromConst.sort()).toEqual([...API_DOC_ERROR_CODES].sort());
  });
});
