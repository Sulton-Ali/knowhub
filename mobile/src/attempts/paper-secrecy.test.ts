import { attemptResumeResponseSchema, attemptStartResponseSchema } from '@knowhub/contracts';

/**
 * Answer-secrecy contract test (task M5 deliverable 4; AGENTS.md hard rule 3, ADR-007).
 *
 * `attemptStartResponseSchema`/`attemptResumeResponseSchema` are declared `z.strictObject`
 * all the way down (`packages/contracts/src/attempts.ts`'s own doc comment says so). A
 * `strictObject` schema in Zod 4 REJECTS a payload carrying an unrecognised key — it does
 * not silently strip it. This test proves that behaviour empirically against a fixture
 * that injects exactly the secrets `docs/05-API.md` § Assessment — taking a test names as
 * forbidden ("what is absent and must stay absent: `isCorrect` on any option,
 * `explanation` on any question, and any answer key"):
 *
 * - `isCorrect` on a question option
 * - `explanation` on a question
 * - `answerKey` on a question (stand-in for a short-answer key leak)
 *
 * If `.safeParse` ever reports `success: true` on any of these fixtures, that is a
 * CONTRACTS BUG — `z.strictObject` would have silently degraded to `z.object` somewhere
 * in the schema tree — and this test is written to fail loudly rather than pass a paper
 * with a leaked secret through.
 */

const BASE_QUESTION = {
  attemptQuestionId: '0192b2e0-0000-7000-8000-0000000000c1',
  type: 'single_choice' as const,
  sortOrder: 1,
  pointsPossible: 1,
  prompt: 'Capital of Uzbekistan?',
  translationFallback: false,
  options: [
    { id: '0192b2e0-0000-7000-8000-0000000000d1', text: 'Tashkent' },
    { id: '0192b2e0-0000-7000-8000-0000000000d2', text: 'Samarkand' },
  ],
};

const BASE_START = {
  attemptId: '0192b2e0-0000-7000-8000-0000000000a1',
  testId: '0192b2e0-0000-7000-8000-0000000000b1',
  attemptNo: 1,
  startedAt: '2026-08-04T10:00:00.000Z',
  deadlineAt: '2026-08-04T10:30:00.000Z',
  serverTime: '2026-08-04T10:00:00.000Z',
  pointsPossible: 1,
  questions: [BASE_QUESTION],
};

describe('attemptStartResponseSchema — answer secrecy', () => {
  it('parses a clean paper (sanity check the fixture itself is valid)', () => {
    expect(attemptStartResponseSchema.safeParse(BASE_START).success).toBe(true);
  });

  it('rejects a paper whose option carries isCorrect', () => {
    const withLeak = {
      ...BASE_START,
      questions: [
        {
          ...BASE_QUESTION,
          options: [{ ...BASE_QUESTION.options[0], isCorrect: true }, BASE_QUESTION.options[1]],
        },
      ],
    };

    const result = attemptStartResponseSchema.safeParse(withLeak);
    if (result.success) {
      throw new Error(
        'CONTRACTS BUG: attemptStartResponseSchema accepted an option carrying isCorrect — ' +
          'strictObject must reject this, not strip it silently.',
      );
    }
    expect(result.success).toBe(false);
  });

  it('rejects a paper whose question carries explanation', () => {
    const withLeak = {
      ...BASE_START,
      questions: [{ ...BASE_QUESTION, explanation: 'Because it is the capital.' }],
    };

    const result = attemptStartResponseSchema.safeParse(withLeak);
    if (result.success) {
      throw new Error(
        'CONTRACTS BUG: attemptStartResponseSchema accepted a question carrying ' +
          'explanation — strictObject must reject this, not strip it silently.',
      );
    }
    expect(result.success).toBe(false);
  });

  it('rejects a paper whose question carries an answer key', () => {
    const withLeak = {
      ...BASE_START,
      questions: [{ ...BASE_QUESTION, answerKey: 'Tashkent' }],
    };

    const result = attemptStartResponseSchema.safeParse(withLeak);
    if (result.success) {
      throw new Error(
        'CONTRACTS BUG: attemptStartResponseSchema accepted a question carrying ' +
          'answerKey — strictObject must reject this, not strip it silently.',
      );
    }
    expect(result.success).toBe(false);
  });
});

describe('attemptResumeResponseSchema — answer secrecy (resume carries the same paper)', () => {
  const BASE_RESUME = { ...BASE_START, answers: [] };

  it('rejects a resumed paper whose option carries isCorrect', () => {
    const withLeak = {
      ...BASE_RESUME,
      questions: [
        {
          ...BASE_QUESTION,
          options: [{ ...BASE_QUESTION.options[0], isCorrect: false }, BASE_QUESTION.options[1]],
        },
      ],
    };

    const result = attemptResumeResponseSchema.safeParse(withLeak);
    if (result.success) {
      throw new Error(
        'CONTRACTS BUG: attemptResumeResponseSchema accepted an option carrying ' +
          'isCorrect on resume — strictObject must reject this, not strip it silently.',
      );
    }
    expect(result.success).toBe(false);
  });
});
