import { describe, expect, it, vi } from 'vitest';

import {
  ATTEMPTS_SWEEP_JOB_NAME,
  ATTEMPTS_SWEEP_SCHEDULER_JOB_ID,
} from './attempts-sweep.constants';
import { AttemptsSweepQueueService } from './attempts-sweep-queue.service';

describe('AttemptsSweepQueueService', () => {
  it('registers the one-minute sweep scheduler on worker boot', async () => {
    const upsertJobScheduler = vi.fn(async () => undefined);
    const queue = { upsertJobScheduler };
    const service = new AttemptsSweepQueueService(queue as never);

    await service.ensureScheduledSweep();

    expect(upsertJobScheduler).toHaveBeenCalledWith(
      ATTEMPTS_SWEEP_SCHEDULER_JOB_ID,
      // Literal, not the imported constant: pins the actual interval so a change to
      // `ATTEMPTS_SWEEP_INTERVAL_MS` moves this assertion out of step and fails it,
      // rather than both sides drifting together.
      { every: 60_000 },
      expect.objectContaining({ name: ATTEMPTS_SWEEP_JOB_NAME, data: {} }),
    );
  });
});
