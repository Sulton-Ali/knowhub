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
 * `markAnswers` (T6-E1) was handed the same `attemptQuestionId` twice in one call. Postgres
 * does NOT reject that: `UPDATE … FROM (VALUES …)` with a repeated key applies one of the
 * rows arbitrarily and reports a row count of 1, so the two marks race on physical order and
 * the loser is discarded silently (verified against Postgres 18.4). A student's question
 * would score whichever of the two the planner reached first. The caller is T6-E2's grading
 * loop, which iterates a frozen paper where `attempt_questions` is `UNIQUE (attempt_id,
 * question_id)` — a duplicate means the loop is broken, not that the data is. Same category
 * as the two errors above: nothing the client did causes it, so there is no `ErrorCode` for
 * it and the global filter maps it to `500 INTERNAL_ERROR`, which is correct. It must never
 * be an arbitrary winner.
 */
export class DuplicateAnswerMarkError extends Error {
  constructor(attemptQuestionId: string) {
    super(
      `markAnswers received attempt_question ${attemptQuestionId} more than once in one call — refusing to let physical row order pick the mark`,
    );
    this.name = 'DuplicateAnswerMarkError';
  }
}

/**
 * `awardPoints` (T6-E1) inserted no `point_events` row and found none already there. The
 * insert is an `INSERT … SELECT` driven off `test_attempts`, so zero rows on both the insert
 * and the read-back means the attempt id does not exist — a caller bug (grading something it
 * never locked), not a client condition. Named rather than a bare `Error` so the test can
 * match the class instead of the message text, and so rewording the message cannot silently
 * turn the assertion into one that passes for the wrong reason.
 */
export class GradingAwardAttemptMissingError extends Error {
  constructor(attemptId: string) {
    super(
      `awardPoints found no point_events row to insert or read back for attempt ${attemptId} — the attempt does not exist`,
    );
    this.name = 'GradingAwardAttemptMissingError';
  }
}

/**
 * `awardPoints`'s conflict read-back (T6-E1) matched more than one ledger row. It filters on
 * exactly the three columns `idempotent_award` is `UNIQUE NULLS NOT DISTINCT` over —
 * `user_id`, `source_type`, `source_id` — so at most one row can qualify. Two means a
 * predicate was lost and the method is about to return an ARBITRARY row's points: a badge
 * award or another student's award reported as this student's test reward, decided by
 * whichever row the planner reached first. Silent and plausible-looking, which is the worst
 * shape for a bug in an append-only points ledger. Caught here so the transaction aborts
 * instead.
 */
export class GradingAwardAmbiguousError extends Error {
  constructor(attemptId: string, rowCount: number) {
    super(
      `awardPoints read back ${rowCount} point_events rows for attempt ${attemptId} — idempotent_award permits at most one, so a filter is missing; refusing to return an arbitrary award`,
    );
    this.name = 'GradingAwardAmbiguousError';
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
