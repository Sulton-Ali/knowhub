import { describe, expect, it, vi } from 'vitest';

import {
  AttemptsGradingService,
  GradingAnswerRowVanishedError,
  GradingFinaliseRaceError,
} from './attempts-grading.service';

/**
 * Two checks that this service's real Postgres path cannot reach through its OWN correct
 * behaviour — see the class doc comments on `GradingAnswerRowVanishedError` /
 * `GradingFinaliseRaceError` in `attempts-grading.service.ts`. Same honest-coverage
 * discipline as `attempts-grading-write.integration.test.ts`'s own stubbed-executor test
 * for `GradingAwardAmbiguousError`: a live-Postgres integration test here would only
 * APPEAR to exercise these two branches, never actually reach them, because nothing in
 * this codebase deletes an `attempt_answers` row mid-transaction and nothing sets
 * `test_attempts.status` away from `in_progress` between this service's own re-check and
 * `finaliseAttempt`, both inside the ONE locked transaction.
 *
 * Both scenarios below use an EMPTY frozen paper deliberately, so `markingService.markQuestion`
 * is never called and this file never has to construct a `MarkQuestionResult`-shaped stub —
 * whose correctness-output field `scripts/guards.sh`'s answer-secrecy grep would otherwise
 * flag. This file stays off every allow-list there, same as the two production files it
 * tests.
 */
function stubDbClient() {
  return { db: { transaction: (cb: (tx: unknown) => unknown) => cb({}) } };
}

/** Answers only the one key `gradeAttempt` reads; throws on any other, so a service that
 * starts reading a second setting fails loudly here instead of receiving `undefined`. */
function stubConfig(graceSeconds = 10) {
  return {
    get(key: string) {
      if (key !== 'ATTEMPT_SUBMIT_GRACE_SECONDS') {
        throw new Error(`stubConfig: unexpected config key ${key}`);
      }
      return graceSeconds;
    },
  };
}

describe('AttemptsGradingService (unit — stubbed dependencies)', () => {
  it('throws GradingAnswerRowVanishedError when markAnswers reports a count that disagrees with what it was given', async () => {
    const writeRepository = {
      lockAttemptForGrading: vi.fn().mockResolvedValue({
        id: 'attempt-1',
        userId: 'user-1',
        testId: 'test-1',
        status: 'in_progress',
        pointsPossible: 10,
        deadlineAt: null,
      }),
      // Given ZERO rows (the frozen paper below is empty), a stubbed count of 1 is the
      // "disagrees" case — the real query can never actually produce this (see header),
      // which is exactly why this is a stub, not a live-Postgres test.
      markAnswers: vi.fn().mockResolvedValue(1),
      finaliseAttempt: vi.fn(),
      awardPoints: vi.fn(),
    };
    const readRepository = {
      findGradingPaper: vi.fn().mockResolvedValue([]),
      findRecordedAnswers: vi.fn().mockResolvedValue([]),
    };
    const gradingRepository = { findCorrectOptionIds: vi.fn().mockResolvedValue([]) };
    const markingService = { markQuestion: vi.fn() };

    const service = new AttemptsGradingService(
      stubDbClient() as never,
      writeRepository as never,
      readRepository as never,
      gradingRepository as never,
      markingService as never,
      stubConfig() as never,
    );

    await expect(
      service.gradeAttempt({
        attemptId: 'attempt-1',
        owner: { userId: 'user-1' },
        trigger: 'submit',
      }),
    ).rejects.toBeInstanceOf(GradingAnswerRowVanishedError);

    expect(markingService.markQuestion).not.toHaveBeenCalled();
    expect(writeRepository.finaliseAttempt).not.toHaveBeenCalled();
    expect(writeRepository.awardPoints).not.toHaveBeenCalled();
  });

  it('throws GradingFinaliseRaceError when finaliseAttempt returns no row despite the in_progress re-check moments earlier', async () => {
    const writeRepository = {
      lockAttemptForGrading: vi.fn().mockResolvedValue({
        id: 'attempt-1',
        userId: 'user-1',
        testId: 'test-1',
        status: 'in_progress',
        pointsPossible: 10,
        deadlineAt: null,
      }),
      markAnswers: vi.fn().mockResolvedValue(0),
      // Structurally impossible against real Postgres while the FOR UPDATE lock this
      // service took on `locked` is held continuously through this same transaction —
      // see the class doc comment.
      finaliseAttempt: vi.fn().mockResolvedValue(undefined),
      awardPoints: vi.fn(),
    };
    const readRepository = {
      findGradingPaper: vi.fn().mockResolvedValue([]),
      findRecordedAnswers: vi.fn().mockResolvedValue([]),
    };
    const gradingRepository = { findCorrectOptionIds: vi.fn().mockResolvedValue([]) };
    const markingService = { markQuestion: vi.fn() };

    const service = new AttemptsGradingService(
      stubDbClient() as never,
      writeRepository as never,
      readRepository as never,
      gradingRepository as never,
      markingService as never,
      stubConfig() as never,
    );

    await expect(
      service.gradeAttempt({
        attemptId: 'attempt-1',
        owner: { userId: 'user-1' },
        trigger: 'submit',
      }),
    ).rejects.toBeInstanceOf(GradingFinaliseRaceError);

    expect(writeRepository.awardPoints).not.toHaveBeenCalled();
  });

  /**
   * Review round 2, item 4: `pointsEarned = award.inserted ? award.points : 0`. The
   * `inserted: false` half is `awardPoints`'s `ON CONFLICT ... DO NOTHING` branch, meaning
   * a ledger row for this attempt already existed. Live, that cannot happen on this path:
   * the service only reaches `awardPoints` for an attempt it just moved OUT of
   * `in_progress` under its own `FOR UPDATE` lock, so no earlier award can exist — the
   * replay/second-grader scenarios all stop at `already_finalised` and never call it at
   * all. So the branch is stubbed here, for the same honest-coverage reason as the two
   * above, rather than faked with a live test that would only appear to reach it.
   *
   * Both directions are pinned: without the `inserted: true` case an
   * `award.inserted ? 0 : award.points` inversion survives, and without the
   * `inserted: false` case a bare `award.points` survives.
   */
  it.each([
    { inserted: true, expectedPointsEarned: 15 },
    { inserted: false, expectedPointsEarned: 0 },
  ])(
    'reports pointsEarned from the award only when it was actually inserted (inserted=$inserted -> $expectedPointsEarned)',
    async ({ inserted, expectedPointsEarned }) => {
      const writeRepository = {
        lockAttemptForGrading: vi.fn().mockResolvedValue({
          id: 'attempt-1',
          userId: 'user-1',
          testId: 'test-1',
          status: 'in_progress',
          pointsPossible: 10,
          deadlineAt: null,
        }),
        markAnswers: vi.fn().mockResolvedValue(0),
        finaliseAttempt: vi.fn().mockResolvedValue({
          status: 'submitted',
          pointsAwarded: 10,
          scorePercent: '100.00',
          passed: true,
        }),
        // Same `points` either way, so ONLY the `inserted` flag can explain the
        // difference between the two cases below.
        awardPoints: vi.fn().mockResolvedValue({ points: 15, inserted }),
      };
      const readRepository = {
        findGradingPaper: vi.fn().mockResolvedValue([]),
        findRecordedAnswers: vi.fn().mockResolvedValue([]),
      };
      const gradingRepository = { findCorrectOptionIds: vi.fn().mockResolvedValue([]) };
      const markingService = { markQuestion: vi.fn() };

      const service = new AttemptsGradingService(
        stubDbClient() as never,
        writeRepository as never,
        readRepository as never,
        gradingRepository as never,
        markingService as never,
        stubConfig() as never,
      );

      const result = await service.gradeAttempt({
        attemptId: 'attempt-1',
        owner: { userId: 'user-1' },
        trigger: 'submit',
      });

      expect(writeRepository.awardPoints).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({
        outcome: 'graded',
        passed: true,
        pointsEarned: expectedPointsEarned,
      });
    },
  );
});
