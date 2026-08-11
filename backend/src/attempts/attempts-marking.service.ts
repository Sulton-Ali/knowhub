import { Injectable } from '@nestjs/common';

import type { QuestionType } from '@knowhub/contracts';

import type { DbExecutor } from '../audit/audit.repository';
import { type MarkQuestionResult, markOptionBasedAnswer } from './attempt-marking';
import { AttemptsShortAnswerMarkingRepository } from './attempts-short-answer-marking.repository';

/**
 * T6-D's single entry point: decides ONE question's marks, for all four question types.
 * T6-E (the grading loop, the sum, `score_percent`, and the `attempt_answers`/
 * `test_attempts`/`point_events` writes) is a separate task and calls this once per
 * question — this class does not loop, does not total, and does not write anything.
 *
 * Dispatches on `questionType`:
 *   - `single_choice` / `true_false` / `multi_choice` -> pure computation
 *     (`attempt-marking.ts`), no DB access.
 *   - `short_answer` -> the NULL/empty (trimmed) `text_answer` short-circuit
 *     (docs/04-DATA-MODEL.md § 7: "reaching a match operator with that value is wrong,
 *     not merely unnecessary") BEFORE ever touching the database, then the SQL-only match
 *     (`AttemptsShortAnswerMarkingRepository`) for anything else. All-or-nothing, same as
 *     `single_choice`/`true_false` — `short_answer` has no partial-credit formula.
 */
export type MarkQuestionInput = {
  attemptQuestionId: string;
  questionType: QuestionType;
  /** `attempt_questions.points_possible` — PER-QUESTION, never the paper's total. */
  pointsPossible: number;
  /** Empty for `short_answer`. */
  correctOptionIds: readonly string[];
  /** The student's selected option ids. Empty for `short_answer`. */
  selectedOptionIds: readonly string[];
  /** The student's short-answer text. `null` (or absent/empty) for every other type, and
   * a legitimate value for an unanswered `short_answer` question — see the NULL/empty
   * ruling above. */
  textAnswer: string | null;
};

export type { MarkQuestionResult };

@Injectable()
export class AttemptsMarkingService {
  constructor(private readonly shortAnswerRepository: AttemptsShortAnswerMarkingRepository) {}

  async markQuestion(executor: DbExecutor, input: MarkQuestionInput): Promise<MarkQuestionResult> {
    switch (input.questionType) {
      case 'single_choice':
      case 'true_false':
      case 'multi_choice':
        return markOptionBasedAnswer({
          attemptQuestionId: input.attemptQuestionId,
          questionType: input.questionType,
          pointsPossible: input.pointsPossible,
          correctOptionIds: input.correctOptionIds,
          selectedOptionIds: input.selectedOptionIds,
        });
      case 'short_answer':
        return this.markShortAnswer(
          executor,
          input.attemptQuestionId,
          input.pointsPossible,
          input.textAnswer,
        );
      default:
        input.questionType satisfies never;
        throw new Error(`markQuestion: unhandled question type ${String(input.questionType)}`);
    }
  }

  private async markShortAnswer(
    executor: DbExecutor,
    attemptQuestionId: string,
    pointsPossible: number,
    textAnswer: string | null,
  ): Promise<MarkQuestionResult> {
    // NULL or empty text_answer scores 0 WITHOUT reaching a match operator
    // (docs/04-DATA-MODEL.md § 7) — NULL/empty compared with `=`, `strpos` or `~` in SQL
    // all produce SQL NULL, not `false`, which would leave `is_correct` NULL on a fully
    // graded attempt, the same value the schema uses for "not yet graded". "Empty" means
    // empty AFTER trimming: a whitespace-only answer such as "   " is a valid stored
    // value, and a `regex` key that matches the empty string (e.g. `^[0-9]*$`) would
    // otherwise award full marks for a blank answer once SQL `trim()` reduces it to "".
    if (textAnswer === null || textAnswer.trim() === '') {
      return { pointsAwarded: 0, isCorrect: false };
    }

    const matched = await this.shortAnswerRepository.matchShortAnswer(
      executor,
      attemptQuestionId,
      textAnswer,
    );
    return {
      isCorrect: matched,
      pointsAwarded: matched ? pointsPossible : 0,
    };
  }
}
