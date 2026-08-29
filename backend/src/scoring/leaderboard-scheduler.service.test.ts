import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { LeaderboardQueueService } from './leaderboard-queue.service';
import { LeaderboardSchedulerService } from './leaderboard-scheduler.service';

describe('LeaderboardSchedulerService', () => {
  it('ensures the hourly materialise run is scheduled AND enqueues one ad hoc run, in that order, on module init', async () => {
    const calls: string[] = [];
    const ensureScheduledMaterialise = vi.fn(async () => {
      calls.push('ensureScheduledMaterialise');
    });
    const enqueueMaterialise = vi.fn(async () => {
      calls.push('enqueueMaterialise');
    });
    const queueService = {
      ensureScheduledMaterialise,
      enqueueMaterialise,
    } as unknown as LeaderboardQueueService;
    const scheduler = new LeaderboardSchedulerService(queueService);

    await scheduler.onModuleInit();

    expect(ensureScheduledMaterialise).toHaveBeenCalledOnce();
    expect(enqueueMaterialise).toHaveBeenCalledOnce();
    expect(calls).toEqual(['ensureScheduledMaterialise', 'enqueueMaterialise']);
  });

  /**
   * Pins the `await` on `ensureScheduledMaterialise` in `onModuleInit` — same reasoning as
   * `scoring-rebuild-scheduler.service.test.ts`'s equivalent test. Without it the call
   * floats: worker boot carries on past a scheduling failure and still logs
   * `leaderboard_materialise_hourly_scheduled`, so the one line an operator would grep
   * for asserts an hourly run is scheduled when none is — and `leaderboard_entries` goes
   * stale until someone notices.
   */
  it('fails module init when the hourly materialise run cannot be scheduled', async () => {
    const failure = new Error('redis unavailable');
    const ensureScheduledMaterialise = vi.fn(async () => {
      throw failure;
    });
    const enqueueMaterialise = vi.fn(async () => undefined);
    const queueService = {
      ensureScheduledMaterialise,
      enqueueMaterialise,
    } as unknown as LeaderboardQueueService;
    const scheduler = new LeaderboardSchedulerService(queueService);
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    try {
      await expect(scheduler.onModuleInit()).rejects.toBe(failure);
      expect(log).not.toHaveBeenCalled();
      expect(enqueueMaterialise).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  /**
   * Pins the `await` on `enqueueMaterialise` too — same failure mode one level later: if
   * this call floated, a failed ad hoc enqueue would still let boot continue and log
   * success, silently leaving `leaderboard_entries` empty until the next hourly tick.
   */
  it('fails module init when the ad hoc enqueue fails, even though the schedule was registered', async () => {
    const failure = new Error('redis unavailable');
    const ensureScheduledMaterialise = vi.fn(async () => undefined);
    const enqueueMaterialise = vi.fn(async () => {
      throw failure;
    });
    const queueService = {
      ensureScheduledMaterialise,
      enqueueMaterialise,
    } as unknown as LeaderboardQueueService;
    const scheduler = new LeaderboardSchedulerService(queueService);
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    try {
      await expect(scheduler.onModuleInit()).rejects.toBe(failure);
      expect(ensureScheduledMaterialise).toHaveBeenCalledOnce();
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
});
