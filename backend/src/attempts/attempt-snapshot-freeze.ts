import type { MatchMode, QuestionType } from '@knowhub/contracts';

import type {
  InsertAttemptQuestionAnswerKeyRow,
  InsertAttemptQuestionOptionRow,
} from './attempts-snapshot-write.repository';

/**
 * Pure merge of the per-question NON-secret resolved option list (id, order, text — the
 * same shape the 201 response is built from) with the secret correctness / short-answer
 * key rows read from `AssessmentSnapshotSourceRepository`, producing exactly the two row
 * arrays `AttemptsSnapshotWriteRepository` is allow-listed to write.
 *
 * Split out of `attempts-start.service.ts` on purpose (reviewer finding, 2026-08-08): that
 * file BUILDS the 201 response body, and a file that both holds a correctness flag in
 * memory and constructs a client-facing response from a nearby structure is exactly the
 * shape `scripts/guards.sh`'s answer-secrecy guard exists to keep watching — allow-listing
 * the whole service would have stopped it watching the one file where a leak would
 * actually get written. This file takes RAW secret rows in, by id, and returns ONLY the
 * two frozen-write row shapes out; it never sees a resolved prompt, a translation, or
 * anything that ends up in a response. `attempts-start.service.ts` calls it once per
 * attempt, passes its result straight to `AttemptsSnapshotWriteRepository`, and otherwise
 * never binds a variable to `isCorrect`/`answerNorm`/`answerText` anywhere in its own
 * source — so it no longer needs a `scripts/guards.sh` allow-list entry, and the guard
 * watches it again.
 *
 * Throws (loudly, synchronously) if a source row is missing for an option that should
 * have one — the same "must fail loudly, never freeze a silent gap" rule
 * docs/04-DATA-MODEL.md § 7 states for a missing translation.
 */

export type ResolvedFreezeOption = { optionId: string; sortOrder: number; text: string };

export type FreezeQuestionInput = {
  attemptQuestionId: string;
  questionId: string;
  questionType: QuestionType;
  /** Already resolved for the attempt's locale and ordered — empty for `short_answer`. */
  options: ResolvedFreezeOption[];
};

/** The exact shape `AssessmentSnapshotSourceRepository.findOptionCorrectness` returns. */
export type OptionCorrectnessSourceRow = { id: string; isCorrect: boolean };

/** The exact shape `AssessmentSnapshotSourceRepository.findShortAnswerKeys` returns. */
export type ShortAnswerKeySourceRow = {
  questionId: string;
  matchMode: MatchMode;
  answerNorm: string;
  answerText: string;
};

export type FrozenSnapshotRows = {
  optionRows: InsertAttemptQuestionOptionRow[];
  answerKeyRows: InsertAttemptQuestionAnswerKeyRow[];
};

export function buildFrozenSnapshotRows(
  questions: FreezeQuestionInput[],
  correctnessSourceRows: OptionCorrectnessSourceRow[],
  shortAnswerKeySourceRows: ShortAnswerKeySourceRow[],
): FrozenSnapshotRows {
  const correctnessByOptionId = new Map(
    correctnessSourceRows.map((row) => [row.id, row.isCorrect]),
  );
  const keysByQuestionId = new Map<string, ShortAnswerKeySourceRow[]>();
  for (const key of shortAnswerKeySourceRows) {
    const list = keysByQuestionId.get(key.questionId) ?? [];
    list.push(key);
    keysByQuestionId.set(key.questionId, list);
  }

  const optionRows: InsertAttemptQuestionOptionRow[] = [];
  const answerKeyRows: InsertAttemptQuestionAnswerKeyRow[] = [];

  for (const question of questions) {
    for (const option of question.options) {
      const isCorrect = correctnessByOptionId.get(option.optionId);
      if (isCorrect === undefined) {
        throw new Error(
          `attempt start freeze: option ${option.optionId} (question ${question.questionId}) has no correctness source row`,
        );
      }
      optionRows.push({
        attemptQuestionId: question.attemptQuestionId,
        optionId: option.optionId,
        sortOrder: option.sortOrder,
        text: option.text,
        isCorrect,
      });
    }

    if (question.questionType === 'short_answer') {
      for (const key of keysByQuestionId.get(question.questionId) ?? []) {
        answerKeyRows.push({
          attemptQuestionId: question.attemptQuestionId,
          matchMode: key.matchMode,
          answerNorm: key.answerNorm,
          answerText: key.answerText,
        });
      }
    }
  }

  return { optionRows, answerKeyRows };
}
