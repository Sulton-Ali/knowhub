import type { QuestionType } from '@knowhub/contracts';

import { MultiChoiceNoCorrectOptionsError } from './attempts-domain.error';

/**
 * Pure per-question marking for the three OPTION-BASED types — `single_choice`,
 * `true_false`, `multi_choice` (docs/04-DATA-MODEL.md § 7, owner ruling 2026-08-10). No DB
 * access here: `correctOptionIds`/`selectedOptionIds` are plain values the caller (T6-E's
 * grading loop) already read — `correctOptionIds` from `AttemptsGradingRepository`
 * (grading-only, ADR-007), `selectedOptionIds` from the student's own `attempt_answers`
 * row, which is never secret. `short_answer` marking is NOT here — it requires the SQL
 * match in `attempts-short-answer-marking.repository.ts` (its key never enters Node at
 * all) and is dispatched separately by `attempts-marking.service.ts`.
 *
 * `pointsPossible` MUST be `attempt_questions.points_possible` — the PER-QUESTION points —
 * never `test_attempts.points_possible`, the whole paper's total. The two columns share a
 * name but not a scope; passing the wrong one silently inflates or deflates every partial
 * score in the paper.
 *
 * **`is_correct` is an exact-set match** between `selectedOptionIds` and
 * `correctOptionIds`, computed once and used for ALL THREE types — including
 * `multi_choice`, where it is independent of `pointsAwarded`. A `multi_choice` answer can
 * legitimately carry `pointsAwarded > 0` and `isCorrect = false` at the same time (partial
 * credit, wrong set) — that is by design, not a bug.
 *
 * **`single_choice` and `true_false` are all-or-nothing**: the full `pointsPossible` when
 * `isCorrect`, `0` otherwise — no partial-credit formula for either.
 *
 * **`multi_choice` partial credit**:
 * ```
 * pointsAwarded = floor(pointsPossible * greatestNet / totalCorrect)
 * greatestNet    = greatest(0, correctSelected - wrongSelected)
 * ```
 * The multiply happens BEFORE the divide — `pointsPossible * greatestNet` is exact integer
 * arithmetic, and only the final division by `totalCorrect` floors. At
 * `pointsPossible = 90`, `totalCorrect = 10`, `greatestNet = 7`, evaluating the division
 * first (`90 * (7/10)`) rounds to `62.999999999999993` in double precision and floors to
 * `62`, one point low — `floor(90 * 7 / 10) = 63` is exact. `attempt-marking.test.ts` pins
 * this exact case.
 *
 * `totalCorrect` is never zero at grading time only because of the authoring-time
 * `NO_CORRECT_OPTION` guard (`assessment.service.ts:264`), not because this formula
 * protects itself against it. If that invariant is ever violated, this throws
 * `MultiChoiceNoCorrectOptionsError` rather than divide by zero — a data-integrity
 * violation, not a runtime risk to route around silently.
 */

export type MarkOptionBasedInput = {
  attemptQuestionId: string;
  questionType: Extract<QuestionType, 'single_choice' | 'true_false' | 'multi_choice'>;
  /** `attempt_questions.points_possible` — PER-QUESTION, never the paper's total. */
  pointsPossible: number;
  /** The frozen correct option id set for this attempt question. */
  correctOptionIds: readonly string[];
  /** The student's selected option ids for this attempt question. */
  selectedOptionIds: readonly string[];
};

export type MarkQuestionResult = {
  pointsAwarded: number;
  isCorrect: boolean;
};

export function markOptionBasedAnswer(input: MarkOptionBasedInput): MarkQuestionResult {
  const correctSet = new Set(input.correctOptionIds);
  const selectedSet = new Set(input.selectedOptionIds);

  const isExactMatch =
    correctSet.size === selectedSet.size && [...correctSet].every((id) => selectedSet.has(id));

  if (input.questionType !== 'multi_choice') {
    return {
      isCorrect: isExactMatch,
      pointsAwarded: isExactMatch ? input.pointsPossible : 0,
    };
  }

  const totalCorrect = correctSet.size;
  if (totalCorrect === 0) {
    throw new MultiChoiceNoCorrectOptionsError(input.attemptQuestionId);
  }

  let correctSelected = 0;
  let wrongSelected = 0;
  for (const id of selectedSet) {
    if (correctSet.has(id)) {
      correctSelected += 1;
    } else {
      wrongSelected += 1;
    }
  }

  const greatestNet = Math.max(0, correctSelected - wrongSelected);
  // Multiply BEFORE divide — see the class-level doc comment for why the other order is
  // wrong even in floating point.
  const pointsAwarded = Math.floor((input.pointsPossible * greatestNet) / totalCorrect);

  return { isCorrect: isExactMatch, pointsAwarded };
}
