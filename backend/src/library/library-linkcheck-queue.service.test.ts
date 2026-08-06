import { describe, expect, it, vi } from 'vitest';

import {
  LIBRARY_LINKCHECK_INTERVAL_MS,
  LIBRARY_LINKCHECK_JOB_NAME,
  LIBRARY_LINKCHECK_SWEEP_JOB_ID,
} from './library-linkcheck.constants';
import { LibraryLinkcheckQueueService } from './library-linkcheck-queue.service';

describe('LibraryLinkcheckQueueService', () => {
  it('registers the weekly sweep scheduler on worker boot', async () => {
    const upsertJobScheduler = vi.fn(async () => undefined);
    const queue = { upsertJobScheduler };
    const service = new LibraryLinkcheckQueueService(queue as never);

    await service.ensureScheduledSweep();

    expect(upsertJobScheduler).toHaveBeenCalledWith(
      LIBRARY_LINKCHECK_SWEEP_JOB_ID,
      { every: LIBRARY_LINKCHECK_INTERVAL_MS },
      expect.objectContaining({
        name: LIBRARY_LINKCHECK_JOB_NAME,
        data: {},
      }),
    );
  });
});
