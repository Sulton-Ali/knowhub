import type { QuestionType } from '@knowhub/contracts';

import { AttemptSnapshotIncompleteError } from './attempts-domain.error';

/**
 * Shared by `attempts.repository.ts` (safe reads, used at start/resume/answer) and
 * `attempts-grading.repository.ts` (secret reads, used at grading) — both sides of the
 * ADR-007 split must agree on what "a complete frozen snapshot" means for a question
 * type, and both must fail loudly on a miss rather than silently treating zero rows as
 * zero correct (docs/04-DATA-MODEL.md § 7 — "zero snapshot rows is a hard error").
 */
export const CHOICE_QUESTION_TYPES: ReadonlySet<QuestionType> = new Set([
  'single_choice',
  'multi_choice',
  'true_false',
]);

export function assertSnapshotComplete(
  attemptQuestionId: string,
  questionType: QuestionType,
  hasFrozenOptionRows: boolean,
  hasFrozenAnswerKeyRow: boolean,
): void {
  if (CHOICE_QUESTION_TYPES.has(questionType) && !hasFrozenOptionRows) {
    throw new AttemptSnapshotIncompleteError(attemptQuestionId, questionType);
  }
  if (questionType === 'short_answer' && !hasFrozenAnswerKeyRow) {
    throw new AttemptSnapshotIncompleteError(attemptQuestionId, questionType);
  }
}
