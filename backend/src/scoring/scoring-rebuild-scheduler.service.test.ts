import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { ScoringRebuildQueueService } from './scoring-rebuild-queue.service';
import { ScoringRebuildSchedulerService } from './scoring-rebuild-scheduler.service';

describe('ScoringRebuildSchedulerService', () => {
  it('ensures the nightly full rebuild is scheduled on module init', async () => {
    const ensureScheduledFullRebuild = vi.fn(async () => undefined);
    const queueService = {
      ensureScheduledFullRebuild,
    } as unknown as ScoringRebuildQueueService;
    const scheduler = new ScoringRebuildSchedulerService(queueService);

    await scheduler.onModuleInit();

    expect(ensureScheduledFullRebuild).toHaveBeenCalledOnce();
  });

  /**
   * Pins the `await` in `onModuleInit`. Without it the call floats: worker boot carries
   * on past a scheduling failure and still logs `scoring_rebuild_nightly_scheduled`, so
   * the one line an operator would grep for asserts a rebuild is scheduled when none is —
   * and `user_stats` drift goes unrepaired until someone notices. Neither vitest nor
   * eslint's `no-floating-promises` caught the missing `await` before this test existed.
   */
  it('fails module init when the nightly full rebuild cannot be scheduled', async () => {
    const failure = new Error('redis unavailable');
    const ensureScheduledFullRebuild = vi.fn(async () => {
      throw failure;
    });
    const queueService = {
      ensureScheduledFullRebuild,
    } as unknown as ScoringRebuildQueueService;
    const scheduler = new ScoringRebuildSchedulerService(queueService);
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    try {
      await expect(scheduler.onModuleInit()).rejects.toBe(failure);
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
});
