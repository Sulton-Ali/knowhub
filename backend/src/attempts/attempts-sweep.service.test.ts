import { describe, expect, it, vi } from 'vitest';

import { ATTEMPTS_SWEEP_BATCH_SIZE } from './attempts-sweep.constants';
import { AttemptsSweepService, SweepAbandonRaceError } from './attempts-sweep.service';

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
    );

    const result = await service.sweepOnce();

    expect(result).toEqual({ due: 0, expired: 0, alreadyFinalised: 0, abandoned: 0 });
    expect(gradingService.gradeAttempt).not.toHaveBeenCalled();
    // Pins the batch size constant the task instructions require, so a hard-coded or
    // accidentally-changed literal is caught here instead of only in production.
    expect(sweepRepository.findDueAttemptIds).toHaveBeenCalledWith(ATTEMPTS_SWEEP_BATCH_SIZE);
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
    );

    const result = await service.sweepOnce();

    expect(result).toEqual({ due: 2, expired: 2, alreadyFinalised: 0, abandoned: 0 });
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
    );

    const result = await service.sweepOnce();

    expect(result).toEqual({ due: 1, expired: 0, alreadyFinalised: 1, abandoned: 0 });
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
    );

    const result = await service.sweepOnce();

    expect(result).toEqual({ due: 1, expired: 0, alreadyFinalised: 0, abandoned: 1 });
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
    );

    const result = await service.sweepOnce();

    expect(result).toEqual({ due: 1, expired: 0, alreadyFinalised: 1, abandoned: 0 });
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
    );

    const result = await service.sweepOnce();

    expect(result).toEqual({ due: 1, expired: 0, alreadyFinalised: 1, abandoned: 0 });
    expect(sweepRepository.finaliseAbandoned).not.toHaveBeenCalled();
  });

  /**
   * Structurally impossible against real Postgres — see `SweepAbandonRaceError`'s own doc
   * comment for why this is a stub, not a live-Postgres integration test, same reasoning as
   * `attempts-grading.service.test.ts`'s `GradingFinaliseRaceError` case.
   */
  it('throws SweepAbandonRaceError when finaliseAbandoned reports no row despite the in_progress re-check moments earlier', async () => {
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
    );

    await expect(service.sweepOnce()).rejects.toBeInstanceOf(SweepAbandonRaceError);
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
    );

    const result = await service.sweepOnce();

    expect(result).toEqual({ due: 3, expired: 1, alreadyFinalised: 1, abandoned: 1 });
  });
});
