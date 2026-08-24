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
});
