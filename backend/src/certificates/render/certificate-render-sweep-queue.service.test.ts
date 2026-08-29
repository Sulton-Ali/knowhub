import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';

import { CertificateRenderSweepQueueService } from './certificate-render-sweep-queue.service';

/** Every identifier this file pins is a LITERAL, never imported from
 * `certificate-render.constants.ts` — same reasoning as `scoring-rebuild-queue.service
 * .test.ts`'s own header: the constants are the thing under test. */
async function createService(queue: unknown): Promise<CertificateRenderSweepQueueService> {
  const moduleRef = await Test.createTestingModule({
    providers: [
      CertificateRenderSweepQueueService,
      { provide: getQueueToken('certificate.render-sweep'), useValue: queue },
    ],
  }).compile();

  return moduleRef.get(CertificateRenderSweepQueueService);
}

describe('CertificateRenderSweepQueueService', () => {
  it('registers the 15-minute sweep scheduler under a stable job id, empty payload', async () => {
    const upsertJobScheduler = vi.fn(async () => undefined);
    const service = await createService({ upsertJobScheduler });

    await service.ensureScheduledSweep();

    expect(upsertJobScheduler).toHaveBeenCalledWith(
      'certificate-render-sweep',
      { every: 900_000 },
      expect.objectContaining({
        name: 'sweep',
        data: {},
        opts: expect.objectContaining({ removeOnComplete: 100, removeOnFail: 500 }),
      }),
    );
  });
});
