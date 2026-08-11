import { describe, expect, it } from 'vitest';

import {
  attemptResumeResponseSchema,
  attemptStartResponseSchema,
  attemptSubmitResponseSchema,
  putAnswerRequestSchema,
  testAnalyticsResponseSchema,
  TEXT_ANSWER_MAX_LENGTH,
} from '../src/index.js';

const attemptId = '01927e1a-0000-7000-8000-000000000010';
const testId = '01927e1a-0000-7000-8000-000000000011';
const attemptQuestionId = '01927e1a-0000-7000-8000-000000000012';
const optionId = '01927e1a-0000-7000-8000-000000000013';
const questionId = '01927e1a-0000-7000-8000-000000000014';

const startPayload = {
  attemptId,
  testId,
  attemptNo: 1,
  startedAt: '2026-08-04T10:00:00Z',
  deadlineAt: '2026-08-04T10:30:00Z',
  serverTime: '2026-08-04T10:00:00Z',
  pointsPossible: 20,
  questions: [
    {
      attemptQuestionId,
      type: 'single_choice' as const,
      sortOrder: 1,
      pointsPossible: 1,
      prompt: 'Which article?',
      translationFallback: false,
      options: [
        { id: optionId, text: 'Article 1' },
        { id: '01927e1a-0000-7000-8000-000000000015', text: 'Article 2' },
      ],
    },
  ],
};

describe('attemptStartResponseSchema', () => {
  it('accepts the documented start-response shape', () => {
    const parsed = attemptStartResponseSchema.safeParse(startPayload);
    expect(parsed.success).toBe(true);
  });

  it('accepts deadlineAt: null for untimed tests', () => {
    const parsed = attemptStartResponseSchema.safeParse({ ...startPayload, deadlineAt: null });
    expect(parsed.success).toBe(true);
  });

  it('accepts a short_answer question with options absent', () => {
    const parsed = attemptStartResponseSchema.safeParse({
      ...startPayload,
      questions: [
        {
          attemptQuestionId,
          type: 'short_answer' as const,
          sortOrder: 1,
          pointsPossible: 1,
          prompt: 'Name the article.',
          translationFallback: false,
        },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts translationFallback: true — one question in the paper fell back to another locale', () => {
    const parsed = attemptStartResponseSchema.safeParse({
      ...startPayload,
      questions: [{ ...startPayload.questions[0], translationFallback: true }],
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a question missing translationFallback — strictObject, not an additive field', () => {
    const questionWithoutFlag: Record<string, unknown> = { ...startPayload.questions[0] };
    delete questionWithoutFlag['translationFallback'];
    const parsed = attemptStartResponseSchema.safeParse({
      ...startPayload,
      questions: [questionWithoutFlag],
    });
    expect(parsed.success).toBe(false);
  });

  // Hard constraint (ADR-007): the shape is strictObject all the way down, so a leaked
  // answer key fails schema parsing rather than only failing code review.
  it('THROWS when an option carries isCorrect', () => {
    const leaking = {
      ...startPayload,
      questions: [
        {
          ...startPayload.questions[0],
          options: [
            { id: optionId, text: 'Article 1', isCorrect: true },
            { id: '01927e1a-0000-7000-8000-000000000015', text: 'Article 2' },
          ],
        },
      ],
    };
    expect(() => attemptStartResponseSchema.parse(leaking)).toThrow();
  });

  it('THROWS when a question carries explanation', () => {
    const leaking = {
      ...startPayload,
      questions: [{ ...startPayload.questions[0], explanation: 'Because…' }],
    };
    expect(() => attemptStartResponseSchema.parse(leaking)).toThrow();
  });

  it('rejects an unknown top-level field', () => {
    const parsed = attemptStartResponseSchema.safeParse({ ...startPayload, shortAnswerKeys: [] });
    expect(parsed.success).toBe(false);
  });
});

describe('attemptResumeResponseSchema', () => {
  const resumePayload = {
    ...startPayload,
    answers: [{ attemptQuestionId, selectedOptionIds: [optionId], textAnswer: null }],
  };

  it('accepts the start shape plus recorded answers', () => {
    const parsed = attemptResumeResponseSchema.safeParse(resumePayload);
    expect(parsed.success).toBe(true);
  });

  it('THROWS when an option in the resumed paper carries isCorrect', () => {
    const leaking = {
      ...resumePayload,
      questions: [
        {
          ...startPayload.questions[0],
          options: [{ id: optionId, text: 'Article 1', isCorrect: false }],
        },
      ],
    };
    expect(() => attemptResumeResponseSchema.parse(leaking)).toThrow();
  });

  it('rejects an answer entry with an unknown field', () => {
    const parsed = attemptResumeResponseSchema.safeParse({
      ...resumePayload,
      answers: [{ attemptQuestionId, selectedOptionIds: [], textAnswer: null, isCorrect: true }],
    });
    expect(parsed.success).toBe(false);
  });
});

describe('putAnswerRequestSchema', () => {
  it('accepts a selected-option answer', () => {
    const parsed = putAnswerRequestSchema.safeParse({
      selectedOptionIds: [optionId],
      textAnswer: null,
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts a short_answer text answer', () => {
    const parsed = putAnswerRequestSchema.safeParse({
      selectedOptionIds: [],
      textAnswer: 'Article 5',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects unknown keys', () => {
    const parsed = putAnswerRequestSchema.safeParse({
      selectedOptionIds: [],
      textAnswer: null,
      attemptQuestionId,
    });
    expect(parsed.success).toBe(false);
  });

  // docs/05-API.md § Answer upsert — `textAnswer` is at most 2000 characters. The bound is
  // inclusive, so 2000 passes and 2001 fails; both edges are pinned so a later `<` / `<=`
  // slip cannot pass silently.
  it('accepts a textAnswer of exactly TEXT_ANSWER_MAX_LENGTH characters', () => {
    const parsed = putAnswerRequestSchema.safeParse({
      selectedOptionIds: [],
      textAnswer: 'a'.repeat(TEXT_ANSWER_MAX_LENGTH),
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a textAnswer one character over the bound', () => {
    const parsed = putAnswerRequestSchema.safeParse({
      selectedOptionIds: [],
      textAnswer: 'a'.repeat(TEXT_ANSWER_MAX_LENGTH + 1),
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.path).toEqual(['textAnswer']);
  });

  it('applies the bound to the documented 2000, not some other number', () => {
    expect(TEXT_ANSWER_MAX_LENGTH).toBe(2000);
  });

  it('still accepts a null textAnswer at any length rule — null is not a string', () => {
    const parsed = putAnswerRequestSchema.safeParse({
      selectedOptionIds: [optionId],
      textAnswer: null,
    });
    expect(parsed.success).toBe(true);
  });
});

describe('attemptSubmitResponseSchema', () => {
  it('parses the documented submit-response shape, certificateCode and newBadges absent', () => {
    const parsed = attemptSubmitResponseSchema.safeParse({
      attemptId,
      status: 'submitted',
      scorePercent: 85,
      pointsAwarded: 17,
      pointsPossible: 20,
      passed: true,
      pointsEarned: 10,
      review: [
        {
          attemptQuestionId,
          prompt: 'Which article?',
          yourAnswer: [optionId],
          correctAnswer: [optionId],
          isCorrect: true,
          pointsAwarded: 1,
          explanation: 'Article 1 governs this case.',
        },
      ],
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.certificateCode).toBeUndefined();
    expect(parsed.data?.newBadges).toBeUndefined();
  });

  it('omits correctAnswer and explanation when reveal_answers is never', () => {
    const parsed = attemptSubmitResponseSchema.safeParse({
      attemptId,
      status: 'submitted',
      scorePercent: 50,
      pointsAwarded: 10,
      pointsPossible: 20,
      passed: false,
      pointsEarned: 0,
      review: [
        {
          attemptQuestionId,
          prompt: 'Which article?',
          yourAnswer: [optionId],
          isCorrect: false,
          pointsAwarded: 0,
        },
      ],
    });
    expect(parsed.success).toBe(true);
  });
});

describe('testAnalyticsResponseSchema', () => {
  it('parses per-question difficulty analytics', () => {
    const parsed = testAnalyticsResponseSchema.safeParse({
      attemptsTotal: 100,
      attemptsSubmitted: 90,
      attemptsExpired: 10,
      passRatePercent: 72.5,
      averageScorePercent: 68.3,
      questions: [{ questionId, timesAnswered: 90, timesCorrect: 60, correctRatePercent: 66.67 }],
    });
    expect(parsed.success).toBe(true);
  });
});
