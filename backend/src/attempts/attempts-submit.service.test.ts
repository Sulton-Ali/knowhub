import { describe, expect, it, vi } from 'vitest';

import { AttemptsSubmitService, buildReviewItems, shouldReveal } from './attempts-submit.service';

/**
 * The reveal gate has TWO layers, and the integration suite cannot pin either one on its
 * own — which the T7-A mutation round proved: three separate mutations that each disable a
 * layer all SURVIVED it.
 *
 * The reason is that the layers mask each other. When the gate is closed the service does
 * not issue the secret reads at all, so the per-item check has nothing to filter and
 * removing it changes nothing; and while the per-item check stands, issuing the reads
 * anyway leaks nothing either. Only both mutations together leak, so no single-mutation
 * test can see either. That is a good property to HAVE and a bad one to leave unproven —
 * "a guard nobody proves fires" is this module's recurring defect.
 *
 * Stubs are what separate them. Layer 1 is pinned by asserting the secret repository is
 * never CALLED; layer 2 by handing the service secret data it would never really receive
 * with the gate shut, and asserting it still withholds it. Neither situation is reachable
 * through real Postgres, so a live test here would look like a pin and not be one — the
 * same reasoning as `attempts-grading.service.test.ts`'s own header.
 */

const ATTEMPT_ID = '00000000-0000-4000-8000-000000000001';
const ATTEMPT_QUESTION_ID = '00000000-0000-4000-8000-000000000002';
const QUESTION_ID = '00000000-0000-4000-8000-000000000003';

function buildService(revealAnswers: 'never' | 'after_submit' | 'after_test_closes') {
  const gradingService = {
    gradeAttempt: vi.fn().mockResolvedValue({
      outcome: 'graded',
      status: 'submitted',
      pointsAwarded: 1,
      scorePercent: '100.00',
      passed: true,
      pointsEarned: 0,
    }),
  };

  const reviewRepository = {
    findGradedAttempt: vi.fn().mockResolvedValue({
      userId: 'user-1',
      testId: '00000000-0000-4000-8000-000000000004',
      status: 'submitted',
      locale: 'uz',
      scorePercent: '100.00',
      passed: true,
      pointsAwarded: 1,
      pointsPossible: 1,
    }),
    findRevealSettings: vi.fn().mockResolvedValue({ revealAnswers, availableTo: null }),
    findReviewPaper: vi.fn().mockResolvedValue([
      {
        attemptQuestionId: ATTEMPT_QUESTION_ID,
        questionId: QUESTION_ID,
        prompt: 'prompt',
        pointsPossible: 1,
      },
    ]),
    findReviewAnswers: vi.fn().mockResolvedValue([]),
    findAwardedPoints: vi.fn().mockResolvedValue(0),
  };

  // Deliberately answers as though the gate were OPEN, whatever the setting. Real Postgres
  // would never be asked with the gate shut; that is exactly what makes this a stub.
  const gradingRepository = {
    findReviewCorrectAnswers: vi
      .fn()
      .mockResolvedValue([
        { attemptQuestionId: ATTEMPT_QUESTION_ID, correctAnswer: ['THE-SECRET-ANSWER'] },
      ]),
    findExplanationsForQuestionIds: vi
      .fn()
      .mockResolvedValue([
        { questionId: QUESTION_ID, locale: 'uz', explanation: 'THE-SECRET-WHY' },
      ]),
  };

  // Stubbed the same way as the rest of this file: the reveal gate is what this suite
  // pins, not badge/certificate wiring (that has its own dedicated coverage), so
  // `runAfterFreshPass` and `resolveCertificateCode` are stubbed to their "nothing to
  // report" shape rather than exercised for real.
  const postGrading = {
    runAfterFreshPass: vi.fn().mockResolvedValue({ newBadges: [], certificateCode: undefined }),
    resolveCertificateCode: vi.fn().mockResolvedValue(undefined),
  };

  const service = new AttemptsSubmitService(
    gradingService as never,
    reviewRepository as never,
    gradingRepository as never,
    postGrading as never,
  );
  return { service, gradingRepository };
}

/**
 * A ROW-2 REPLAY (`gradeAttempt`'s `outcome: 'already_finalised'`) rebuilding the `200`
 * body from a passing attempt. `postGrading.resolveCertificateCode` stands in for the
 * UNGUARDED direct call the T13 addendum removed from this call site: it rejects, so a
 * regression that reverts to calling it directly turns this replay's `200` into a
 * rejection. `postGrading.certificateStep` stands in for the GUARDED wrapper the call site
 * now goes through — the same one `runAfterFreshPass` uses — and resolves cleanly to
 * `undefined`, exactly the shape that method degrades to internally when the eligibility
 * read it wraps throws (pinned at that layer in `attempts-post-grading.service.test.ts`).
 */
function buildReplayService() {
  const gradingService = {
    gradeAttempt: vi.fn().mockResolvedValue({
      outcome: 'already_finalised',
      status: 'submitted',
      pointsAwarded: 1,
      scorePercent: '100.00',
      passed: true,
      pointsEarned: 0,
    }),
  };

  const reviewRepository = {
    findGradedAttempt: vi.fn().mockResolvedValue({
      userId: 'user-1',
      testId: '00000000-0000-4000-8000-000000000004',
      status: 'submitted',
      locale: 'uz',
      scorePercent: '100.00',
      passed: true,
      pointsAwarded: 1,
      pointsPossible: 1,
    }),
    findRevealSettings: vi.fn().mockResolvedValue({ revealAnswers: 'never', availableTo: null }),
    findReviewPaper: vi.fn().mockResolvedValue([]),
    findReviewAnswers: vi.fn().mockResolvedValue([]),
    findAwardedPoints: vi.fn().mockResolvedValue(1),
  };

  const gradingRepository = {
    findReviewCorrectAnswers: vi.fn().mockResolvedValue([]),
    findExplanationsForQuestionIds: vi.fn().mockResolvedValue([]),
  };

  const postGrading = {
    runAfterFreshPass: vi.fn().mockResolvedValue({ newBadges: [], certificateCode: undefined }),
    certificateStep: vi.fn().mockResolvedValue(undefined),
    resolveCertificateCode: vi.fn().mockRejectedValue(new Error('eligibility read boom')),
  };

  const service = new AttemptsSubmitService(
    gradingService as never,
    reviewRepository as never,
    gradingRepository as never,
    postGrading as never,
  );
  return { service, postGrading };
}

describe('AttemptsSubmitService — row-2 replay, certificate eligibility read', () => {
  it(
    'a replay whose certificate eligibility read throws stays a graded 200 with ' +
      'certificateCode undefined, never a rejection (routes through the guarded ' +
      'certificateStep, not resolveCertificateCode directly)',
    async () => {
      const { service, postGrading } = buildReplayService();

      const result = await service.submit('user-1', ATTEMPT_ID);

      if (result.outcome !== 'graded') {
        throw new Error('unreachable');
      }
      expect(result.body.certificateCode).toBeUndefined();
      expect(postGrading.certificateStep).toHaveBeenCalledWith(
        ATTEMPT_ID,
        '00000000-0000-4000-8000-000000000004',
      );
      expect(postGrading.resolveCertificateCode).not.toHaveBeenCalled();
    },
  );
});

describe('AttemptsSubmitService — the reveal gate (unit, stubbed)', () => {
  it("withholds the answer key even when the repository hands it over anyway (reveal 'never')", async () => {
    const { service } = buildService('never');

    const result = await service.submit('user-1', ATTEMPT_ID);
    if (result.outcome !== 'graded') {
      throw new Error('unreachable');
    }

    const [item] = result.body.review;
    expect(item?.correctAnswer).toBeUndefined();
    expect(item?.explanation).toBeUndefined();
    // Belt and braces: the secret strings must appear NOWHERE in the response, not merely
    // be absent from the two fields this test names.
    expect(JSON.stringify(result.body)).not.toContain('THE-SECRET');
  });

  it('does not even ASK for the answer key when the gate is shut', async () => {
    const { service, gradingRepository } = buildService('never');

    await service.submit('user-1', ATTEMPT_ID);

    // The strongest form the gate can take: with `reveal_answers = 'never'` the secret
    // never enters the process at all, so there is nothing to leak by a later mistake.
    expect(gradingRepository.findReviewCorrectAnswers).not.toHaveBeenCalled();
    expect(gradingRepository.findExplanationsForQuestionIds).not.toHaveBeenCalled();
  });

  it('does ask, and does return the key, when the gate is open', async () => {
    const { service, gradingRepository } = buildService('after_submit');

    const result = await service.submit('user-1', ATTEMPT_ID);
    if (result.outcome !== 'graded') {
      throw new Error('unreachable');
    }

    expect(gradingRepository.findReviewCorrectAnswers).toHaveBeenCalledTimes(1);
    expect(result.body.review[0]?.correctAnswer).toEqual(['THE-SECRET-ANSWER']);
    expect(result.body.review[0]?.explanation).toBe('THE-SECRET-WHY');
  });
});

describe('shouldReveal', () => {
  const at = (iso: string) => new Date(iso);

  it("'after_submit' always reveals once graded", () => {
    expect(
      shouldReveal({ revealAnswers: 'after_submit', availableTo: null }, at('2026-01-01')),
    ).toBe(true);
  });

  it("'never' never reveals", () => {
    expect(
      shouldReveal({ revealAnswers: 'never', availableTo: at('2020-01-01') }, at('2026-01-01')),
    ).toBe(false);
  });

  it("'after_test_closes' with no closing date never reveals", () => {
    // `now > null` is `true` in JavaScript, so an unguarded comparison reveals immediately —
    // the silent early leak docs/05-API.md rules against by name.
    expect(
      shouldReveal({ revealAnswers: 'after_test_closes', availableTo: null }, at('2026-01-01')),
    ).toBe(false);
  });

  it("'after_test_closes' reveals only after the closing date has passed", () => {
    expect(
      shouldReveal(
        { revealAnswers: 'after_test_closes', availableTo: at('2026-06-01') },
        at('2026-01-01'),
      ),
    ).toBe(false);
    expect(
      shouldReveal(
        { revealAnswers: 'after_test_closes', availableTo: at('2026-06-01') },
        at('2026-12-01'),
      ),
    ).toBe(true);
  });
});

describe('buildReviewItems — the reveal gate, layer 2', () => {
  const paper = [
    {
      attemptQuestionId: ATTEMPT_QUESTION_ID,
      questionId: QUESTION_ID,
      prompt: 'prompt',
      pointsPossible: 1,
    },
  ];
  const correctAnswers = [
    { attemptQuestionId: ATTEMPT_QUESTION_ID, correctAnswer: ['THE-SECRET-ANSWER'] },
  ];
  const explanationByQuestion = new Map([[QUESTION_ID, 'THE-SECRET-WHY']]);
  const answers = [
    {
      attemptQuestionId: ATTEMPT_QUESTION_ID,
      selectedOptionIds: ['chosen'],
      textAnswer: null,
      isCorrect: true,
      pointsAwarded: 1,
    },
  ];

  /**
   * The case the real service cannot produce, and the reason this function is separate: the
   * gate is SHUT and the answer key is in hand anyway. Deleting either `revealing &&` check
   * makes this test fail; through the service alone, both deletions were invisible.
   */
  it('withholds a correct answer and an explanation it was handed, when the gate is shut', () => {
    const [item] = buildReviewItems({
      paper,
      answers,
      correctAnswers,
      explanationByQuestion,
      revealing: false,
    });

    expect(item?.correctAnswer).toBeUndefined();
    expect(item?.explanation).toBeUndefined();
    expect(JSON.stringify(item)).not.toContain('THE-SECRET');
    // The gate covers those two fields ONLY — the student's own result comes back either
    // way (docs/05-API.md § The reveal gate).
    expect(item).toMatchObject({ isCorrect: true, pointsAwarded: 1, yourAnswer: ['chosen'] });
  });

  it('returns both when the gate is open', () => {
    const [item] = buildReviewItems({
      paper,
      answers,
      correctAnswers,
      explanationByQuestion,
      revealing: true,
    });

    expect(item?.correctAnswer).toEqual(['THE-SECRET-ANSWER']);
    expect(item?.explanation).toBe('THE-SECRET-WHY');
  });

  it('a short-answer submission comes back as its text; an unanswered question as an empty array', () => {
    const items = buildReviewItems({
      paper: [paper[0]!, { ...paper[0]!, attemptQuestionId: 'aq-2', questionId: 'q-2' }],
      answers: [
        {
          attemptQuestionId: ATTEMPT_QUESTION_ID,
          selectedOptionIds: [],
          textAnswer: 'typed answer',
          isCorrect: false,
          pointsAwarded: 0,
        },
      ],
      correctAnswers: [],
      explanationByQuestion: new Map(),
      revealing: true,
    });

    expect(items[0]?.yourAnswer).toEqual(['typed answer']);
    expect(items[1]).toMatchObject({ yourAnswer: [], isCorrect: false, pointsAwarded: 0 });
  });
});
