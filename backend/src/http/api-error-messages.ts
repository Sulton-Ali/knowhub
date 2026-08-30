import { ErrorCode, type ErrorCode as ErrorCodeType } from '@knowhub/contracts';

/** English messages for logs and developers only (docs/05-API.md § Errors). */
export const API_ERROR_MESSAGES: Record<ErrorCodeType, string> = {
  [ErrorCode.VALIDATION_FAILED]: 'Request body failed validation.',
  [ErrorCode.INVALID_RICH_TEXT]: 'Rich text contains a disallowed node or mark.',
  [ErrorCode.INVALID_VIDEO_URL]: 'Video URL is not a recognised YouTube or Vimeo URL.',
  [ErrorCode.BADGE_NOT_MANUAL]: 'Only a manual badge can be awarded by hand.',
  [ErrorCode.BADGE_INACTIVE]: 'An inactive badge cannot be awarded by hand.',
  [ErrorCode.UNAUTHENTICATED]: 'Missing or expired session.',
  [ErrorCode.EMAIL_NOT_VERIFIED]: 'Verified email is required for this action.',
  [ErrorCode.NOT_OWNER]: 'Authenticated user does not own this resource.',
  [ErrorCode.TEACHER_NOT_VERIFIED]: 'Teacher application is not approved yet.',
  [ErrorCode.ACCOUNT_NOT_ACTIVE]: 'Account is suspended or deleted.',
  [ErrorCode.ACCESS_DENIED]: 'Access level not satisfied.',
  [ErrorCode.CANNOT_REVOKE_OWN_SUPER_ADMIN]: 'You cannot revoke your own super_admin role.',
  [ErrorCode.SELF_MODERATION_FORBIDDEN]:
    'A moderator cannot approve or reject their own submission.',
  [ErrorCode.NOT_FOUND]: 'Resource was not found or is not visible.',
  [ErrorCode.ATTEMPT_ALREADY_ACTIVE]: 'An in-progress attempt already exists.',
  [ErrorCode.ATTEMPT_ALREADY_SUBMITTED]: 'Attempt was already submitted.',
  [ErrorCode.ATTEMPT_NOT_IN_PROGRESS]: 'Attempt is no longer in progress.',
  [ErrorCode.ATTEMPT_NOT_GRADED]: 'Attempt has no result to review.',
  [ErrorCode.CERTIFICATE_NOT_RENDERED]: 'Certificate PDF has not been rendered yet.',
  [ErrorCode.IDEMPOTENCY_KEY_REUSED]:
    'Idempotency-Key was already used with a different request body.',
  [ErrorCode.DUPLICATE_LIBRARY_URL]: 'Library URL already exists.',
  [ErrorCode.SLUG_TAKEN]: 'Slug is already used in this locale.',
  [ErrorCode.ALREADY_DECIDED]: 'This item already received a moderation decision.',
  [ErrorCode.REVISION_PENDING]:
    'This item has a revision awaiting a moderation decision and cannot be archived yet.',
  [ErrorCode.TEACHER_APPLICATION_ALREADY_PENDING]:
    'A pending teacher application already exists for this user.',
  [ErrorCode.TEACHER_ALREADY_VERIFIED]: 'This user is already a verified teacher.',
  [ErrorCode.TEACHER_APPLICANT_NOT_ACTIVE]:
    'The applicant is no longer an active account and cannot be decided on.',
  [ErrorCode.BADGE_IN_USE]: 'Badge has been awarded to at least one user and cannot be deleted.',
  [ErrorCode.CANNOT_REMOVE_LAST_SUPER_ADMIN]:
    'This is the last super_admin — revoking it would leave the platform with none.',
  [ErrorCode.ATTEMPT_DEADLINE_PASSED]: 'Attempt deadline has passed.',
  [ErrorCode.MAX_ATTEMPTS_REACHED]: 'Maximum attempts reached for this test.',
  [ErrorCode.TEST_NOT_AVAILABLE]: 'Test is not available.',
  [ErrorCode.POOL_TOO_SMALL]: 'Question pool is too small for this test.',
  [ErrorCode.MISSING_TRANSLATION]: 'Required translation is missing.',
  [ErrorCode.RATE_LIMITED]: 'Rate limit exceeded.',
  [ErrorCode.INTERNAL_ERROR]: 'An unexpected error occurred.',
};
