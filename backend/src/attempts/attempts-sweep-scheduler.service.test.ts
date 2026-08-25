import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { AttemptsSweepQueueService } from './attempts-sweep-queue.service';
import { AttemptsSweepSchedulerService } from './attempts-sweep-scheduler.service';

describe('AttemptsSweepSchedulerService', () => {
  it('ensures the sweep is scheduled on module init', async () => {
    const ensureScheduledSweep = vi.fn(async () => undefined);
    const queueService = { ensureScheduledSweep } as unknown as AttemptsSweepQueueService;
    const scheduler = new AttemptsSweepSchedulerService(queueService);

    await scheduler.onModuleInit();

    expect(ensureScheduledSweep).toHaveBeenCalledOnce();
  });

  /**
   * Pins the `await` in `onModuleInit`. Without it the call floats: worker boot carries
   * on past a scheduling failure and still logs `attempts_sweep_scheduled`, so the one
   * line an operator would grep for asserts a sweep is scheduled when none is — and
   * expired attempts stay `in_progress`, locking those students out of the test. Neither
   * vitest nor eslint's `no-floating-promises` caught the missing `await` before this
   * test existed.
   */
  it('fails module init when the sweep cannot be scheduled', async () => {
    const failure = new Error('redis unavailable');
    const ensureScheduledSweep = vi.fn(async () => {
      throw failure;
    });
    const queueService = { ensureScheduledSweep } as unknown as AttemptsSweepQueueService;
    const scheduler = new AttemptsSweepSchedulerService(queueService);
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    try {
      await expect(scheduler.onModuleInit()).rejects.toBe(failure);
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
});
