import { describe, expect, it, vi } from 'vitest';

import { LibraryLinkcheckQueueService } from './library-linkcheck-queue.service';
import { LibraryLinkcheckSchedulerService } from './library-linkcheck-scheduler.service';

describe('LibraryLinkcheckSchedulerService', () => {
  it('ensures the sweep is scheduled on module init', async () => {
    const ensureScheduledSweep = vi.fn(async () => undefined);
    const queueService = { ensureScheduledSweep } as unknown as LibraryLinkcheckQueueService;
    const scheduler = new LibraryLinkcheckSchedulerService(queueService);

    await scheduler.onModuleInit();

    expect(ensureScheduledSweep).toHaveBeenCalledOnce();
  });
});
