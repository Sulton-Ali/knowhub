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
