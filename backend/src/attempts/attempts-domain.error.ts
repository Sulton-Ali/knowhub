import { type ErrorCode as ErrorCodeType } from '@knowhub/contracts';

/**
 * A frozen snapshot row (a choice question's shown options, or a short-answer
 * question's key) missing entirely is a data-integrity bug, not a client-triggered
 * condition. docs/04-DATA-MODEL.md § 7 states the same principle for the adjacent case
 * of a missing translation: "a missing translation must fail loudly at attempt start,
 * not freeze an empty string or silently write the wrong language." A missing snapshot
 * row is this module's application of that same principle — it is not itself a quote
 * from the doc. Nothing the client did causes this, so there is nothing in the
 * documented `ErrorCode` catalogue for it: the global exception filter maps any
 * undocumented thrown `Error` to `500 INTERNAL_ERROR`, which is the correct behaviour
 * here — this must surface loudly, never as a silently-zero-scored question.
 */
export class AttemptSnapshotIncompleteError extends Error {
  constructor(attemptQuestionId: string, questionType: string) {
    super(
      `attempt_question ${attemptQuestionId} (type=${questionType}) has zero frozen snapshot rows`,
    );
    this.name = 'AttemptSnapshotIncompleteError';
  }
}

/**
 * Multi-choice partial credit (docs/04-DATA-MODEL.md § 7, owner ruling 2026-08-10) divides
 * by `totalCorrect`. `totalCorrect` is never zero at grading time only because of an
 * authoring-time guard (`NO_CORRECT_OPTION`, `assessment.service.ts:264`), not because the
 * formula protects itself — the ruling is explicit that reaching zero here "must fail
 * loudly ... rather than silently score the question", the same category as
 * `AttemptSnapshotIncompleteError` above: nothing the client did causes this, so there is
 * nothing in the documented `ErrorCode` catalogue for it, and the global exception filter
 * maps any undocumented thrown `Error` to `500 INTERNAL_ERROR`.
 */
export class MultiChoiceNoCorrectOptionsError extends Error {
  constructor(attemptQuestionId: string) {
    super(
      `multi_choice attempt_question ${attemptQuestionId} has zero correct options (totalCorrect = 0) — data-integrity violation, refusing to divide`,
    );
    this.name = 'MultiChoiceNoCorrectOptionsError';
  }
}

/**
 * The client-triggered counterpart to the error above: a plain `Error` carrying a
 * documented `ErrorCode` (duck-typed — `docs/05-API.md` § Response conventions), mapped
 * to its HTTP status by `backend/src/http/domain-error.ts`. Same shape as every other
 * module's `throw<Module>DomainError` (`assessment-domain.error.ts`,
 * `content-domain.error.ts`, …) — attempt start (T4) uses it for `TEST_NOT_AVAILABLE`,
 * `MAX_ATTEMPTS_REACHED`, `POOL_TOO_SMALL`, `ATTEMPT_ALREADY_ACTIVE` and `NOT_FOUND`.
 */
export function throwAttemptsDomainError(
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
