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
    );

    await expect(
      service.gradeAttempt({
        attemptId: 'attempt-1',
        owner: { userId: 'user-1' },
        status: 'submitted',
        markSubmitted: true,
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
    );

    await expect(
      service.gradeAttempt({
        attemptId: 'attempt-1',
        owner: { userId: 'user-1' },
        status: 'submitted',
        markSubmitted: true,
      }),
    ).rejects.toBeInstanceOf(GradingFinaliseRaceError);

    expect(writeRepository.awardPoints).not.toHaveBeenCalled();
  });
});
