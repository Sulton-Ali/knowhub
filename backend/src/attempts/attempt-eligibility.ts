import { ErrorCode } from '@knowhub/contracts';

import { throwAttemptsDomainError } from './attempts-domain.error';

/**
 * Pure eligibility gate for `POST /tests/{testId}/attempts` (docs/05-API.md § Assessment
 * — taking a test: "teacher-authored rules are enforced here: publish status,
 * availability window, max_attempts, and the one-active-attempt constraint"). Every input
 * is a plain value the service already read — no DB access here, so every edge case is a
 * unit test, not a Testcontainers round trip.
 *
 * The one-active-attempt constraint is deliberately NOT checked here (owner decision,
 * 2026-08-08 — see the T4 task brief): it is enforced by the database's
 * `one_active_attempt_per_test` partial unique index, and the service maps that
 * constraint's `23505` violation to `ATTEMPT_ALREADY_ACTIVE` at insert time. A read-then-
 * check here would race under concurrent requests exactly the way the roadmap's bolded
 * test ("two concurrent start requests produce exactly one attempt") exists to catch —
 * only the database can make that check atomic.
 */
export type AttemptEligibilityInput = {
  /** `tests.status` — only `'published'` may be attempted. */
  testStatus: string;
  availableFrom: Date | null;
  availableTo: Date | null;
  /** `tests.max_attempts` — `null` means unlimited. */
  maxAttempts: number | null;
  /** How many attempts (any status) this user already holds on this test. */
  priorAttemptsCount: number;
  /** The ACTIVE pool size for this test — `test_questions` joined to `questions` and
   * filtered to `is_active = true` (owner ruling, 2026-08-08, docs/04-DATA-MODEL.md § 6),
   * not the raw `test_questions` row count. The caller (`AssessmentAttemptSafeRepository
   * .listPoolEntries`) already applies that filter; this value must never be the raw
   * count, or `POOL_TOO_SMALL` stops catching a pool whose active rows fell below
   * `questionCount` while its raw row count did not. */
  poolSize: number;
  questionCount: number;
  now: Date;
};

export function assertAttemptEligible(input: AttemptEligibilityInput): void {
  if (input.testStatus !== 'published') {
    throwAttemptsDomainError(ErrorCode.TEST_NOT_AVAILABLE);
  }

  if (input.availableFrom !== null && input.now < input.availableFrom) {
    throwAttemptsDomainError(ErrorCode.TEST_NOT_AVAILABLE);
  }

  if (input.availableTo !== null && input.now > input.availableTo) {
    throwAttemptsDomainError(ErrorCode.TEST_NOT_AVAILABLE);
  }

  if (input.maxAttempts !== null && input.priorAttemptsCount >= input.maxAttempts) {
    throwAttemptsDomainError(ErrorCode.MAX_ATTEMPTS_REACHED);
  }

  if (input.poolSize < input.questionCount) {
    throwAttemptsDomainError(ErrorCode.POOL_TOO_SMALL);
  }
}
