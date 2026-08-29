import { describe, expect, it, vi } from 'vitest';

import { AttemptsReviewService, isReviewable } from './attempts-review.service';
import type { GradedAttemptRow } from './attempts-review-read.repository';

/**
 * `GET /attempts/{attemptId}/review` — the precedence table and the reveal gate's FIRST
 * layer, both stubbed.
 *
 * Stubs are what make the load-bearing assertion expressible at all. The claim this file
 * exists to pin is not "an in-progress attempt gets a 409" — an integration test can see
 * that. It is that the answer key is never even ASKED FOR on that path (AGENTS.md hard
 * rule 3; docs/05-API.md: "the status check must come before the read, not alongside it").
 * A 409 with a leaked read behind it looks identical from HTTP; only a spy on the secret
 * repository can tell the two apart.
 *
 * The gate's SECOND layer (`buildReviewItems` withholding a key it was handed) is shared
 * with submit and already pinned in `attempts-submit.service.test.ts` — that file owns the
 * builder, so re-pinning it here would duplicate the assertion rather than add one.
 */

const ATTEMPT_ID = '00000000-0000-4000-8000-000000000001';
const ATTEMPT_QUESTION_ID = '00000000-0000-4000-8000-000000000002';
const QUESTION_ID = '00000000-0000-4000-8000-000000000003';
const OWNER = 'user-1';

type Overrides = {
  attempt?: GradedAttemptRow | undefined;
  revealAnswers?: 'never' | 'after_submit' | 'after_test_closes';
  availableTo?: Date | null;
  answers?: unknown[];
};

const TEST_ID = '00000000-0000-4000-8000-000000000004';

const gradedAttempt = (over: Partial<GradedAttemptRow> = {}): GradedAttemptRow => ({
  userId: OWNER,
  testId: TEST_ID,
  status: 'submitted',
  locale: 'uz',
  scorePercent: '75.00',
  passed: true,
  pointsAwarded: 3,
  pointsPossible: 4,
  ...over,
});

function buildService(over: Overrides = {}) {
  const reviewRepository = {
    findGradedAttempt: vi
      .fn()
      .mockResolvedValue('attempt' in over ? over.attempt : gradedAttempt()),
    findRevealSettings: vi.fn().mockResolvedValue({
      revealAnswers: over.revealAnswers ?? 'after_submit',
      availableTo: over.availableTo ?? null,
    }),
    findReviewPaper: vi.fn().mockResolvedValue([
      {
        attemptQuestionId: ATTEMPT_QUESTION_ID,
        questionId: QUESTION_ID,
        prompt: 'frozen prompt',
        pointsPossible: 1,
      },
    ]),
    findReviewAnswers: vi.fn().mockResolvedValue(over.answers ?? []),
    // Present on the repository and deliberately never used by this endpoint: the review
    // response carries no `pointsEarned`. Spied so the omission is provable, not assumed.
    findAwardedPoints: vi.fn().mockResolvedValue(10),
  };

  // Answers as though the gate were OPEN, whatever the setting — the same stub discipline
  // `attempts-submit.service.test.ts` uses. Real Postgres would never be asked with the
  // gate shut, which is exactly the point.
  const gradingRepository = {
    findReviewCorrectAnswers: vi
      .fn()
      .mockResolvedValue([
        { attemptQuestionId: ATTEMPT_QUESTION_ID, correctAnswer: ['THE-SECRET-ANSWER'] },
      ]),
    findExplanationsForQuestionIds: vi.fn().mockResolvedValue([
      { questionId: QUESTION_ID, locale: 'uz', explanation: 'THE-SECRET-WHY' },
      { questionId: QUESTION_ID, locale: 'ru', explanation: 'THE-SECRET-WRONG-LOCALE' },
    ]),
  };

  const service = new AttemptsReviewService(reviewRepository as never, gradingRepository as never);
  return { service, reviewRepository, gradingRepository };
}

/** Every path that must not reach an answer key asserts through this, so no row of the
 * precedence table can pass by asserting only its HTTP outcome. */
function expectNoSecretRead(gradingRepository: {
  findReviewCorrectAnswers: { mock: unknown };
  findExplanationsForQuestionIds: { mock: unknown };
}) {
  expect(gradingRepository.findReviewCorrectAnswers).not.toHaveBeenCalled();
  expect(gradingRepository.findExplanationsForQuestionIds).not.toHaveBeenCalled();
}

describe('AttemptsReviewService — the precedence table', () => {
  it("row 1: an attempt that is not the caller's is not_found, and no answer key is read", async () => {
    const { service, gradingRepository } = buildService({
      attempt: gradedAttempt({ userId: 'someone-else' }),
    });

    expect(await service.review(OWNER, ATTEMPT_ID)).toEqual({ outcome: 'not_found' });
    expectNoSecretRead(gradingRepository);
  });

  it('row 1: a missing attempt is the SAME not_found — the API never confirms an attempt id to a non-owner', async () => {
    const { service } = buildService({ attempt: undefined });

    expect(await service.review(OWNER, ATTEMPT_ID)).toEqual({ outcome: 'not_found' });
  });

  it("row 1 beats row 2: another student's in_progress attempt is not_found, not not_graded", async () => {
    // Order matters, not just the two codes. A 409 here would confirm the id exists just as
    // loudly as the 403 the doc rules out.
    const { service } = buildService({
      attempt: gradedAttempt({ userId: 'someone-else', status: 'in_progress' }),
    });

    expect(await service.review(OWNER, ATTEMPT_ID)).toEqual({ outcome: 'not_found' });
  });

  it('row 2: in_progress is not_graded, and the answer key is NEVER ASKED FOR (AGENTS.md hard rule 3)', async () => {
    const { service, gradingRepository } = buildService({
      attempt: gradedAttempt({ status: 'in_progress', scorePercent: null, passed: null }),
    });

    expect(await service.review(OWNER, ATTEMPT_ID)).toEqual({ outcome: 'not_graded' });
    // The whole reason this endpoint is allowed to touch those columns at all.
    expectNoSecretRead(gradingRepository);
  });

  it('row 3: abandoned is not_graded too, even with a NULL score_percent — graded_has_score does not constrain it', async () => {
    const { service, gradingRepository } = buildService({
      attempt: gradedAttempt({
        status: 'abandoned',
        scorePercent: null,
        passed: null,
        pointsAwarded: null,
      }),
    });

    expect(await service.review(OWNER, ATTEMPT_ID)).toEqual({ outcome: 'not_graded' });
    expectNoSecretRead(gradingRepository);
  });

  it('row 4: submitted is a review', async () => {
    const { service } = buildService();

    const result = await service.review(OWNER, ATTEMPT_ID);

    expect(result.outcome).toBe('review');
  });

  it('row 4: expired is a review too — the timed-out student this endpoint exists for', async () => {
    const { service } = buildService({ attempt: gradedAttempt({ status: 'expired' }) });

    const result = await service.review(OWNER, ATTEMPT_ID);

    expect(result.outcome).toBe('review');
    if (result.outcome !== 'review') {
      throw new Error('unreachable');
    }
    expect(result.body.status).toBe('expired');
  });
});

describe('isReviewable — the sole constructor of ReviewableAttempt', () => {
  it('accepts exactly the two statuses that carry a result', () => {
    expect(isReviewable(gradedAttempt({ status: 'submitted' }))).toBe(true);
    expect(isReviewable(gradedAttempt({ status: 'expired' }))).toBe(true);
    expect(isReviewable(gradedAttempt({ status: 'in_progress' }))).toBe(false);
    expect(isReviewable(gradedAttempt({ status: 'abandoned' }))).toBe(false);
  });

  it('refuses a status it has never heard of, rather than serving it a review', () => {
    // Fail-closed: written positively, a fifth `attempt_status` is refused by default. The
    // negative form ("not in_progress and not abandoned") would hand it the answer key.
    const future = gradedAttempt({ status: 'under_appeal' as never });
    expect(isReviewable(future)).toBe(false);
  });
});

describe('AttemptsReviewService — the response body', () => {
  it('carries the score fields and NOTHING from submit that describes an award', async () => {
    const { service, reviewRepository } = buildService();

    const result = await service.review(OWNER, ATTEMPT_ID);
    if (result.outcome !== 'review') {
      throw new Error('unreachable');
    }

    expect(result.body).toMatchObject({
      attemptId: ATTEMPT_ID,
      status: 'submitted',
      scorePercent: 75,
      pointsAwarded: 3,
      pointsPossible: 4,
      passed: true,
    });
    // A re-readable endpoint must not repeat what submit AWARDED once — a client would be
    // invited to read a second GET as a second award (docs/05-API.md).
    expect(Object.keys(result.body).sort()).toEqual([
      'attemptId',
      'passed',
      'pointsAwarded',
      'pointsPossible',
      'review',
      'scorePercent',
      'status',
    ]);
    // Stronger than the key check: the ledger is not even consulted, so there is no number
    // to accidentally start returning.
    expect(reviewRepository.findAwardedPoints).not.toHaveBeenCalled();
  });

  it('an unanswered question comes back with an empty yourAnswer and zero points', async () => {
    // Grading writes no `attempt_answers` row for a question the student skipped, so the
    // paper read finds it and the answer read does not — the LEFT JOIN docs/05-API.md names.
    const { service } = buildService({ answers: [] });

    const result = await service.review(OWNER, ATTEMPT_ID);
    if (result.outcome !== 'review') {
      throw new Error('unreachable');
    }

    expect(result.body.review).toHaveLength(1);
    expect(result.body.review[0]).toMatchObject({
      attemptQuestionId: ATTEMPT_QUESTION_ID,
      prompt: 'frozen prompt',
      yourAnswer: [],
      pointsAwarded: 0,
    });
  });
});

describe('AttemptsReviewService — the reveal gate, layer 1', () => {
  it("'after_submit' reveals: the key is asked for and returned", async () => {
    const { service, gradingRepository } = buildService({ revealAnswers: 'after_submit' });

    const result = await service.review(OWNER, ATTEMPT_ID);
    if (result.outcome !== 'review') {
      throw new Error('unreachable');
    }

    expect(gradingRepository.findReviewCorrectAnswers).toHaveBeenCalledTimes(1);
    expect(result.body.review[0]?.correctAnswer).toEqual(['THE-SECRET-ANSWER']);
    // The attempt's OWN frozen locale, with no fallback to another language.
    expect(result.body.review[0]?.explanation).toBe('THE-SECRET-WHY');
  });

  it("'never' withholds both gated fields and does not even ASK for them", async () => {
    const { service, gradingRepository } = buildService({ revealAnswers: 'never' });

    const result = await service.review(OWNER, ATTEMPT_ID);
    if (result.outcome !== 'review') {
      throw new Error('unreachable');
    }

    expect(result.body.review[0]?.correctAnswer).toBeUndefined();
    expect(result.body.review[0]?.explanation).toBeUndefined();
    expect(JSON.stringify(result.body)).not.toContain('THE-SECRET');
    expectNoSecretRead(gradingRepository);
    // The gate covers those two fields ONLY — the student's own result comes back under
    // `never` too (docs/05-API.md § The reveal gate).
    expect(result.body).toMatchObject({ scorePercent: 75, passed: true });
  });

  it("'after_test_closes' with available_to IS NULL never reveals", async () => {
    // `now > null` is `true` in JavaScript. An unguarded comparison would reveal
    // immediately — the silent early leak docs/05-API.md rules against by name, and the
    // exact opposite of the setting the teacher chose.
    const { service, gradingRepository } = buildService({
      revealAnswers: 'after_test_closes',
      availableTo: null,
    });

    const result = await service.review(OWNER, ATTEMPT_ID);
    if (result.outcome !== 'review') {
      throw new Error('unreachable');
    }

    expect(result.body.review[0]?.correctAnswer).toBeUndefined();
    expect(JSON.stringify(result.body)).not.toContain('THE-SECRET');
    expectNoSecretRead(gradingRepository);
  });

  it("'after_test_closes' withholds while the test is still open and reveals once it has closed", async () => {
    const stillOpen = buildService({
      revealAnswers: 'after_test_closes',
      availableTo: new Date(Date.now() + 60 * 60 * 1000),
    });
    const openResult = await stillOpen.service.review(OWNER, ATTEMPT_ID);
    if (openResult.outcome !== 'review') {
      throw new Error('unreachable');
    }
    expect(openResult.body.review[0]?.correctAnswer).toBeUndefined();
    expectNoSecretRead(stillOpen.gradingRepository);

    const closed = buildService({
      revealAnswers: 'after_test_closes',
      availableTo: new Date(Date.now() - 60 * 60 * 1000),
    });
    const closedResult = await closed.service.review(OWNER, ATTEMPT_ID);
    if (closedResult.outcome !== 'review') {
      throw new Error('unreachable');
    }
    expect(closedResult.body.review[0]?.correctAnswer).toEqual(['THE-SECRET-ANSWER']);
  });
});
