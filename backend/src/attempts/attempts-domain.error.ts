/**
 * A frozen snapshot row (a choice question's shown options, or a short-answer
 * question's key) missing entirely is a data-integrity bug, not a client-triggered
 * condition — see docs/04-DATA-MODEL.md § 7 ("zero snapshot rows is a hard error").
 * Nothing the client did causes this, so there is nothing in the documented
 * `ErrorCode` catalogue for it: the global exception filter maps any undocumented
 * thrown `Error` to `500 INTERNAL_ERROR`, which is the correct behaviour here — this
 * must surface loudly, never as a silently-zero-scored question.
 */
export class AttemptSnapshotIncompleteError extends Error {
  constructor(attemptQuestionId: string, questionType: string) {
    super(
      `attempt_question ${attemptQuestionId} (type=${questionType}) has zero frozen snapshot rows`,
    );
    this.name = 'AttemptSnapshotIncompleteError';
  }
}
