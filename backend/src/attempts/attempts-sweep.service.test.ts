import { describe, expect, it, vi } from 'vitest';

import { AttemptsSweepService } from './attempts-sweep.service';

/**
 * Unit-level (stubbed dependencies), same discipline as
 * `attempts-grading.service.test.ts`: this file exercises the ORCHESTRATION logic —
 * batching, outcome counting, and the abandoned escape hatch's wiring — with a fake
 * `gradeAttempt` and a fake `AttemptsSweepRepository`. What `gradeAttempt` itself does
 * with a real Postgres row (a real score, credit for answered questions, the
 * `deadline_at IS NULL` guard, points idempotency) is covered by
 * `attempts-sweep.integration.test.ts` instead, against real Postgres — a stub here would
 * only APPEAR to cover it.
 */

function stubDbClient() {
  return { db: { transaction: (cb: (tx: unknown) => unknown) => cb({}) } };
}

/**
 * T7: every `gradeAttempt` stub in this file resolves `passed: false` (or
 * `already_finalised`/a throw) — this suite exercises the ORCHESTRATION logic, not the
 * post-grading chain, which has its own dedicated coverage
 * (`attempts-post-grading.service.test.ts`, `attempts-submit.service.integration.test.ts`,
 * `attempts-sweep.integration.test.ts`). Neither stub below is ever called by any test
 * here; they exist only to satisfy the constructor.
 */
function stubReviewRepository() {
  return { findGradedAttempt: vi.fn() };
}
function stubPostGrading() {
  return { runAfterFreshPass: vi.fn(), resolveCertificateCode: vi.fn() };
}

describe('AttemptsSweepService (unit — stubbed dependencies)', () => {
  it('does nothing and reports every count as zero when there are no due attempts', async () => {
    const sweepRepository = {
      findDueAttemptIds: vi.fn().mockResolvedValue([]),
      lockAttemptForAbandon: vi.fn(),
      finaliseAbandoned: vi.fn(),
    };
    const gradingService = { gradeAttempt: vi.fn() };

    const service = new AttemptsSweepService(
      stubDbClient() as never,
      sweepRepository as never,
      gradingService as never,
      stubReviewRepository() as never,
      stubPostGrading() as never,
    );

    const result = await service.sweepOnce();

    expect(result).toEqual({ due: 0, expired: 0, alreadyFinalised: 0, abandoned: 0, failed: 0 });
    expect(gradingService.gradeAttempt).not.toHaveBeenCalled();
    // Pinned against the LITERAL `200`, not the imported `ATTEMPTS_SWEEP_BATCH_SIZE`
    // symbol — comparing the call to the same symbol the service itself imports would
    // still pass even if the constant's value changed, since both sides would move
    // together. `200` is the value `attempts-sweep.constants.ts` and the task
    // instructions require; a change to the constant must be visible here.
    expect(sweepRepository.findDueAttemptIds).toHaveBeenCalledWith(200);
  });

  it('calls gradeAttempt for every due attempt with owner: unchecked and trigger: sweep, and counts a graded outcome as expired', async () => {
    const sweepRepository = {
      findDueAttemptIds: vi.fn().mockResolvedValue(['attempt-1', 'attempt-2']),
      lockAttemptForAbandon: vi.fn(),
      finaliseAbandoned: vi.fn(),
    };
    const gradingService = {
      gradeAttempt: vi.fn().mockResolvedValue({
        outcome: 'graded',
        status: 'expired',
        pointsAwarded: 3,
        scorePercent: '30.00',
        passed: false,
        pointsEarned: 0,
      }),
    };

    const service = new AttemptsSweepService(
      stubDbClient() as never,
      sweepRepository as never,
      gradingService as never,
      stubReviewRepository() as never,
      stubPostGrading() as never,
    );

    const result = await service.sweepOnce();

    expect(result).toEqual({ due: 2, expired: 2, alreadyFinalised: 0, abandoned: 0, failed: 0 });
    expect(gradingService.gradeAttempt).toHaveBeenCalledTimes(2);
    expect(gradingService.gradeAttempt).toHaveBeenNthCalledWith(1, {
      attemptId: 'attempt-1',
      owner: 'unchecked',
      trigger: 'sweep',
    });
    expect(gradingService.gradeAttempt).toHaveBeenNthCalledWith(2, {
      attemptId: 'attempt-2',
      owner: 'unchecked',
      trigger: 'sweep',
    });
  });

  it('counts an already_finalised outcome as a skip, not an error, and never touches the abandoned repository methods', async () => {
    const sweepRepository = {
      findDueAttemptIds: vi.fn().mockResolvedValue(['attempt-1']),
      lockAttemptForAbandon: vi.fn(),
      finaliseAbandoned: vi.fn(),
    };
    const gradingService = {
      gradeAttempt: vi
        .fn()
        .mockResolvedValue({ outcome: 'already_finalised', status: 'submitted' }),
    };

    const service = new AttemptsSweepService(
      stubDbClient() as never,
      sweepRepository as never,
      gradingService as never,
      stubReviewRepository() as never,
      stubPostGrading() as never,
    );

    const result = await service.sweepOnce();

    expect(result).toEqual({ due: 1, expired: 0, alreadyFinalised: 1, abandoned: 0, failed: 0 });
    expect(sweepRepository.lockAttemptForAbandon).not.toHaveBeenCalled();
    expect(sweepRepository.finaliseAbandoned).not.toHaveBeenCalled();
  });

  it('when gradeAttempt throws, marks the attempt abandoned through the lock-then-conditional-update pair, and counts it as abandoned', async () => {
    const sweepRepository = {
      findDueAttemptIds: vi.fn().mockResolvedValue(['attempt-1']),
      lockAttemptForAbandon: vi.fn().mockResolvedValue({ status: 'in_progress' }),
      finaliseAbandoned: vi.fn().mockResolvedValue({ status: 'abandoned' }),
    };
    const gradingService = {
      gradeAttempt: vi.fn().mockRejectedValue(new Error('a snapshot row is missing')),
    };

    const service = new AttemptsSweepService(
      stubDbClient() as never,
      sweepRepository as never,
      gradingService as never,
      stubReviewRepository() as never,
      stubPostGrading() as never,
    );

    const result = await service.sweepOnce();

    expect(result).toEqual({ due: 1, expired: 0, alreadyFinalised: 0, abandoned: 1, failed: 0 });
    expect(sweepRepository.lockAttemptForAbandon).toHaveBeenCalledTimes(1);
    expect(sweepRepository.finaliseAbandoned).toHaveBeenCalledTimes(1);
  });

  it('when gradeAttempt throws but a concurrent writer already moved the attempt off in_progress, does not write abandoned and counts it as already_finalised instead', async () => {
    const sweepRepository = {
      findDueAttemptIds: vi.fn().mockResolvedValue(['attempt-1']),
      // A racing submit won: the lock sees the winner's final, non-in_progress status.
      lockAttemptForAbandon: vi.fn().mockResolvedValue({ status: 'submitted' }),
      finaliseAbandoned: vi.fn(),
    };
    const gradingService = {
      gradeAttempt: vi.fn().mockRejectedValue(new Error('boom')),
    };

    const service = new AttemptsSweepService(
      stubDbClient() as never,
      sweepRepository as never,
      gradingService as never,
      stubReviewRepository() as never,
      stubPostGrading() as never,
    );

    const result = await service.sweepOnce();

    expect(result).toEqual({ due: 1, expired: 0, alreadyFinalised: 1, abandoned: 0, failed: 0 });
    expect(sweepRepository.finaliseAbandoned).not.toHaveBeenCalled();
  });

  it('when gradeAttempt throws and the attempt row is entirely gone, does not write abandoned and counts it as already_finalised instead', async () => {
    const sweepRepository = {
      findDueAttemptIds: vi.fn().mockResolvedValue(['attempt-1']),
      lockAttemptForAbandon: vi.fn().mockResolvedValue(undefined),
      finaliseAbandoned: vi.fn(),
    };
    const gradingService = {
      gradeAttempt: vi.fn().mockRejectedValue(new Error('boom')),
    };

    const service = new AttemptsSweepService(
      stubDbClient() as never,
      sweepRepository as never,
      gradingService as never,
      stubReviewRepository() as never,
      stubPostGrading() as never,
    );

    const result = await service.sweepOnce();

    expect(result).toEqual({ due: 1, expired: 0, alreadyFinalised: 1, abandoned: 0, failed: 0 });
    expect(sweepRepository.finaliseAbandoned).not.toHaveBeenCalled();
  });

  /**
   * `finaliseAbandoned` reporting no row despite the in_progress re-check moments earlier
   * is structurally impossible against real Postgres — see `SweepAbandonRaceError`'s own
   * doc comment for why this is a stub, not a live-Postgres integration test, same
   * reasoning as `attempts-grading.service.test.ts`'s `GradingFinaliseRaceError` case.
   * `markAbandoned` still throws `SweepAbandonRaceError` internally, but `sweepOne` now
   * catches it the same as any other abandon failure — it must NOT reject `sweepOnce`
   * (review finding CRITICAL): counted in `failed`, logged, and the batch continues.
   */
  it('when finaliseAbandoned reports no row despite the in_progress re-check moments earlier, sweepOnce does not reject — it counts the attempt as failed', async () => {
    const sweepRepository = {
      findDueAttemptIds: vi.fn().mockResolvedValue(['attempt-1']),
      lockAttemptForAbandon: vi.fn().mockResolvedValue({ status: 'in_progress' }),
      finaliseAbandoned: vi.fn().mockResolvedValue(undefined),
    };
    const gradingService = {
      gradeAttempt: vi.fn().mockRejectedValue(new Error('boom')),
    };

    const service = new AttemptsSweepService(
      stubDbClient() as never,
      sweepRepository as never,
      gradingService as never,
      stubReviewRepository() as never,
      stubPostGrading() as never,
    );

    const result = await service.sweepOnce();

    expect(result).toEqual({ due: 1, expired: 0, alreadyFinalised: 0, abandoned: 0, failed: 1 });
  });

  /**
   * The CRITICAL review finding: `markAbandoned` failing for one attempt (for ANY reason —
   * a transient DB error here, not the structurally-impossible `SweepAbandonRaceError`)
   * must cost only that attempt. Reproduces the reviewer's own repro exactly: `gradeAttempt`
   * rejects for both due attempts, and `lockAttemptForAbandon` — the first statement of
   * `markAbandoned`'s own transaction — rejects for `attempt-1` only. Before the fix, that
   * rejection propagated out of `sweepOnce()` entirely and `attempt-2` was never reached.
   */
  it('when the first attempt fails both grading and abandoning, the batch still processes the second attempt', async () => {
    const sweepRepository = {
      findDueAttemptIds: vi.fn().mockResolvedValue(['attempt-1', 'attempt-2']),
      lockAttemptForAbandon: vi.fn().mockImplementation((_tx: unknown, attemptId: string) => {
        if (attemptId === 'attempt-1') {
          return Promise.reject(new Error('connection terminated unexpectedly'));
        }
        return Promise.resolve({ status: 'in_progress' });
      }),
      finaliseAbandoned: vi.fn().mockResolvedValue({ status: 'abandoned' }),
    };
    const gradingService = {
      gradeAttempt: vi.fn().mockRejectedValue(new Error('ungradeable')),
    };

    const service = new AttemptsSweepService(
      stubDbClient() as never,
      sweepRepository as never,
      gradingService as never,
      stubReviewRepository() as never,
      stubPostGrading() as never,
    );

    const result = await service.sweepOnce();

    // attempt-1: gradeAttempt threw, then markAbandoned also threw — failed, not abandoned.
    // attempt-2: gradeAttempt threw, then markAbandoned succeeded — abandoned.
    expect(result).toEqual({ due: 2, expired: 0, alreadyFinalised: 0, abandoned: 1, failed: 1 });
    // The reviewer's own repro assertion: gradeAttempt reached BOTH ids, proving
    // attempt-1's abandon failure did not stop the loop before attempt-2.
    expect(gradingService.gradeAttempt).toHaveBeenCalledTimes(2);
    expect(sweepRepository.finaliseAbandoned).toHaveBeenCalledTimes(1);
    expect(sweepRepository.finaliseAbandoned).toHaveBeenCalledWith(expect.anything(), 'attempt-2');
  });

  it('mixes outcomes correctly across one batch: graded, already_finalised and abandoned all counted independently', async () => {
    const sweepRepository = {
      findDueAttemptIds: vi.fn().mockResolvedValue(['a', 'b', 'c']),
      lockAttemptForAbandon: vi.fn().mockResolvedValue({ status: 'in_progress' }),
      finaliseAbandoned: vi.fn().mockResolvedValue({ status: 'abandoned' }),
    };
    const gradingService = {
      gradeAttempt: vi
        .fn()
        .mockResolvedValueOnce({
          outcome: 'graded',
          status: 'expired',
          pointsAwarded: 1,
          scorePercent: '10.00',
          passed: false,
          pointsEarned: 0,
        })
        .mockResolvedValueOnce({ outcome: 'already_finalised', status: 'submitted' })
        .mockRejectedValueOnce(new Error('ungradeable')),
    };

    const service = new AttemptsSweepService(
      stubDbClient() as never,
      sweepRepository as never,
      gradingService as never,
      stubReviewRepository() as never,
      stubPostGrading() as never,
    );

    const result = await service.sweepOnce();

    expect(result).toEqual({ due: 3, expired: 1, alreadyFinalised: 1, abandoned: 1, failed: 0 });
  });
});
