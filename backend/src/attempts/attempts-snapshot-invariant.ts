import type { QuestionType } from '@knowhub/contracts';

import { AttemptSnapshotIncompleteError } from './attempts-domain.error';

/**
 * Shared by `attempts.repository.ts` (safe reads, used at start/resume/answer) and
 * `attempts-grading.repository.ts` (secret reads, used at grading) — both sides of the
 * ADR-007 split must agree on what "a complete frozen snapshot" means for a question
 * type, and both must fail loudly on a miss rather than silently treating zero rows as
 * zero correct. This is this module's own rule, applying the same principle
 * docs/04-DATA-MODEL.md § 7 states for the adjacent missing-translation case: a missing
 * requirement must fail loudly at attempt start, never freeze (or grade) a silent gap.
 *
 * The `switch` below is exhaustive over `QuestionType` on purpose, rather than a
 * `Set.has()` check against a hand-maintained list of "the choice-shaped types": a fifth
 * question type added later and left unhandled here is a compile error (the `default`
 * branch's `questionType satisfies never`), not a silent pass-through with no snapshot
 * check at all.
 */
export function assertSnapshotComplete(
  attemptQuestionId: string,
  questionType: QuestionType,
  hasFrozenOptionRows: boolean,
  hasFrozenAnswerKeyRow: boolean,
): void {
  switch (questionType) {
    case 'single_choice':
    case 'multi_choice':
    case 'true_false':
      if (!hasFrozenOptionRows) {
        throw new AttemptSnapshotIncompleteError(attemptQuestionId, questionType);
      }
      return;
    case 'short_answer':
      if (!hasFrozenAnswerKeyRow) {
        throw new AttemptSnapshotIncompleteError(attemptQuestionId, questionType);
      }
      return;
    default:
      questionType satisfies never;
      throw new Error(`assertSnapshotComplete: unhandled question type ${String(questionType)}`);
  }
}
