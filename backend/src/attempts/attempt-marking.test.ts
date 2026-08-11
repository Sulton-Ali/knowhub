import { describe, expect, it } from 'vitest';

import { MultiChoiceNoCorrectOptionsError } from './attempts-domain.error';
import { markOptionBasedAnswer } from './attempt-marking';

const ATTEMPT_QUESTION_ID = 'aq-1';

describe('markOptionBasedAnswer — single_choice / true_false (all-or-nothing)', () => {
  it('exact match: full points, isCorrect true', () => {
    const result = markOptionBasedAnswer({
      attemptQuestionId: ATTEMPT_QUESTION_ID,
      questionType: 'single_choice',
      pointsPossible: 5,
      correctOptionIds: ['a'],
      selectedOptionIds: ['a'],
    });
    expect(result).toEqual({ pointsAwarded: 5, isCorrect: true });
  });

  it('wrong option: 0 points, isCorrect false', () => {
    const result = markOptionBasedAnswer({
      attemptQuestionId: ATTEMPT_QUESTION_ID,
      questionType: 'single_choice',
      pointsPossible: 5,
      correctOptionIds: ['a'],
      selectedOptionIds: ['b'],
    });
    expect(result).toEqual({ pointsAwarded: 0, isCorrect: false });
  });

  it('true_false: unanswered (empty selection) scores 0, not correct', () => {
    const result = markOptionBasedAnswer({
      attemptQuestionId: ATTEMPT_QUESTION_ID,
      questionType: 'true_false',
      pointsPossible: 1,
      correctOptionIds: ['true-opt'],
      selectedOptionIds: [],
    });
    expect(result).toEqual({ pointsAwarded: 0, isCorrect: false });
  });

  it('there is no partial credit for single_choice — a bigger pointsPossible does not change the all-or-nothing outcome', () => {
    const result = markOptionBasedAnswer({
      attemptQuestionId: ATTEMPT_QUESTION_ID,
      questionType: 'single_choice',
      pointsPossible: 90,
      correctOptionIds: ['a'],
      selectedOptionIds: ['a'],
    });
    expect(result).toEqual({ pointsAwarded: 90, isCorrect: true });
  });
});

describe('markOptionBasedAnswer — multi_choice partial credit (docs/04-DATA-MODEL.md § 7)', () => {
  it('the pinned multiply-before-divide case: points_possible=90, totalCorrect=10, greatestNet=7 -> 63, not 62', () => {
    // Six correct out of ten plus... constructed directly to hit greatestNet=7 with
    // totalCorrect=10: 7 correct selected, 0 wrong selected.
    const correctOptionIds = Array.from({ length: 10 }, (_, i) => `c${i}`);
    const selectedOptionIds = correctOptionIds.slice(0, 7); // 7 correct, 0 wrong -> net = 7
    const result = markOptionBasedAnswer({
      attemptQuestionId: ATTEMPT_QUESTION_ID,
      questionType: 'multi_choice',
      pointsPossible: 90,
      correctOptionIds,
      selectedOptionIds,
    });
    // floor(90 * 7 / 10) = 63 (exact). Evaluating the divide first would floor
    // 90 * (7/10) = 62.999999999999993 in double precision -> 62, one point low.
    expect(result.pointsAwarded).toBe(63);
    expect(result.isCorrect).toBe(false); // 7 of 10 correct selected, not the full set
  });

  it('worked example, points_possible=1, 3 correct options: all three right scores full marks (1)', () => {
    const result = markOptionBasedAnswer({
      attemptQuestionId: ATTEMPT_QUESTION_ID,
      questionType: 'multi_choice',
      pointsPossible: 1,
      correctOptionIds: ['a', 'b', 'c'],
      selectedOptionIds: ['a', 'b', 'c'],
    });
    expect(result).toEqual({ pointsAwarded: 1, isCorrect: true });
  });

  it('worked example, points_possible=1: exactly two of three (nothing else) scores floor(1*2/3) = 0', () => {
    const result = markOptionBasedAnswer({
      attemptQuestionId: ATTEMPT_QUESTION_ID,
      questionType: 'multi_choice',
      pointsPossible: 1,
      correctOptionIds: ['a', 'b', 'c'],
      selectedOptionIds: ['a', 'b'],
    });
    expect(result).toEqual({ pointsAwarded: 0, isCorrect: false });
  });

  it('worked example, points_possible=1: three correct plus one wrong ALSO scores 0 — the wrong pick cancels exactly one correct pick', () => {
    const result = markOptionBasedAnswer({
      attemptQuestionId: ATTEMPT_QUESTION_ID,
      questionType: 'multi_choice',
      pointsPossible: 1,
      correctOptionIds: ['a', 'b', 'c'],
      selectedOptionIds: ['a', 'b', 'c', 'wrong'],
    });
    // net = 3 - 1 = 2, same as picking only two of three: floor(1*2/3) = 0.
    expect(result).toEqual({ pointsAwarded: 0, isCorrect: false });
  });

  it('worked example, points_possible=3, 3 correct options: all three right scores full marks (3)', () => {
    const result = markOptionBasedAnswer({
      attemptQuestionId: ATTEMPT_QUESTION_ID,
      questionType: 'multi_choice',
      pointsPossible: 3,
      correctOptionIds: ['a', 'b', 'c'],
      selectedOptionIds: ['a', 'b', 'c'],
    });
    expect(result).toEqual({ pointsAwarded: 3, isCorrect: true });
  });

  it('worked example, points_possible=3: two of three only scores floor(3*2/3) = 2', () => {
    const result = markOptionBasedAnswer({
      attemptQuestionId: ATTEMPT_QUESTION_ID,
      questionType: 'multi_choice',
      pointsPossible: 3,
      correctOptionIds: ['a', 'b', 'c'],
      selectedOptionIds: ['a', 'b'],
    });
    expect(result).toEqual({ pointsAwarded: 2, isCorrect: false });
  });

  it('worked example, points_possible=3: three plus one wrong ALSO scores 2 — same tie as the two-of-three case', () => {
    const result = markOptionBasedAnswer({
      attemptQuestionId: ATTEMPT_QUESTION_ID,
      questionType: 'multi_choice',
      pointsPossible: 3,
      correctOptionIds: ['a', 'b', 'c'],
      selectedOptionIds: ['a', 'b', 'c', 'wrong'],
    });
    expect(result).toEqual({ pointsAwarded: 2, isCorrect: false });
  });

  it('worked example, points_possible=3: two correct plus one wrong is a DISTINCT outcome (1), not a tie with either case above', () => {
    const result = markOptionBasedAnswer({
      attemptQuestionId: ATTEMPT_QUESTION_ID,
      questionType: 'multi_choice',
      pointsPossible: 3,
      correctOptionIds: ['a', 'b', 'c'],
      selectedOptionIds: ['a', 'b', 'wrong'],
    });
    // net = 2 - 1 = 1: floor(3*1/3) = 1 — neither full marks nor the two-of-three score.
    expect(result).toEqual({ pointsAwarded: 1, isCorrect: false });
  });

  it('nothing selected: greatestNet clamps to 0 via greatest(0, ...), never negative', () => {
    const result = markOptionBasedAnswer({
      attemptQuestionId: ATTEMPT_QUESTION_ID,
      questionType: 'multi_choice',
      pointsPossible: 3,
      correctOptionIds: ['a', 'b', 'c'],
      selectedOptionIds: ['wrong1', 'wrong2'],
    });
    expect(result).toEqual({ pointsAwarded: 0, isCorrect: false });
  });

  it('is_correct is a pure exact-set match, independent of pointsAwarded: full correct set plus one extra wrong option scores partial points but isCorrect stays false', () => {
    const result = markOptionBasedAnswer({
      attemptQuestionId: ATTEMPT_QUESTION_ID,
      questionType: 'multi_choice',
      pointsPossible: 3,
      correctOptionIds: ['a', 'b', 'c'],
      selectedOptionIds: ['a', 'b', 'c', 'wrong'],
    });
    expect(result.pointsAwarded).toBeGreaterThan(0);
    expect(result.isCorrect).toBe(false);
  });

  it('totalCorrect = 0 (data-integrity violation, should never happen past the authoring-time NO_CORRECT_OPTION guard): throws MultiChoiceNoCorrectOptionsError rather than divide by zero', () => {
    expect(() =>
      markOptionBasedAnswer({
        attemptQuestionId: ATTEMPT_QUESTION_ID,
        questionType: 'multi_choice',
        pointsPossible: 3,
        correctOptionIds: [],
        selectedOptionIds: ['a'],
      }),
    ).toThrow(MultiChoiceNoCorrectOptionsError);
  });
});
