import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { LeaderboardQueueService } from './leaderboard-queue.service';
import { LeaderboardSchedulerService } from './leaderboard-scheduler.service';

describe('LeaderboardSchedulerService', () => {
  it('ensures the hourly materialise run is scheduled on module init', async () => {
    const ensureScheduledMaterialise = vi.fn(async () => undefined);
    const queueService = {
      ensureScheduledMaterialise,
    } as unknown as LeaderboardQueueService;
    const scheduler = new LeaderboardSchedulerService(queueService);

    await scheduler.onModuleInit();

    expect(ensureScheduledMaterialise).toHaveBeenCalledOnce();
  });

  /**
   * Pins the `await` in `onModuleInit` — same reasoning as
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
    const queueService = {
      ensureScheduledMaterialise,
    } as unknown as LeaderboardQueueService;
    const scheduler = new LeaderboardSchedulerService(queueService);
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    try {
      await expect(scheduler.onModuleInit()).rejects.toBe(failure);
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
});
