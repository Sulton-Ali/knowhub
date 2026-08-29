import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { CertificateRenderSweepQueueService } from './certificate-render-sweep-queue.service';
import { CertificateRenderSweepSchedulerService } from './certificate-render-sweep-scheduler.service';

describe('CertificateRenderSweepSchedulerService', () => {
  it('ensures the sweep is scheduled on module init', async () => {
    const ensureScheduledSweep = vi.fn(async () => undefined);
    const queueService = {
      ensureScheduledSweep,
    } as unknown as CertificateRenderSweepQueueService;
    const scheduler = new CertificateRenderSweepSchedulerService(queueService);

    await scheduler.onModuleInit();

    expect(ensureScheduledSweep).toHaveBeenCalledOnce();
  });

  /** Pins the `await` in `onModuleInit` — the same regression `scoring-rebuild-scheduler
   * .service.test.ts` guards against for its own scheduler. */
  it('fails module init when the sweep cannot be scheduled', async () => {
    const failure = new Error('redis unavailable');
    const ensureScheduledSweep = vi.fn(async () => {
      throw failure;
    });
    const queueService = {
      ensureScheduledSweep,
    } as unknown as CertificateRenderSweepQueueService;
    const scheduler = new CertificateRenderSweepSchedulerService(queueService);
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    try {
      await expect(scheduler.onModuleInit()).rejects.toBe(failure);
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
});
