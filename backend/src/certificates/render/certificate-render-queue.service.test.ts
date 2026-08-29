import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';

import { CertificateRenderQueueService } from './certificate-render-queue.service';

const CERT_ID = '660e8400-e29b-41d4-a716-446655440000';

/**
 * Every identifier this file pins is written as a LITERAL, never imported from
 * `certificate-render.constants.ts` — the same "constants are the thing under test"
 * reasoning `media-queue.service.test.ts` documents for itself.
 */
async function createService(queue: unknown): Promise<CertificateRenderQueueService> {
  const moduleRef = await Test.createTestingModule({
    providers: [
      CertificateRenderQueueService,
      { provide: getQueueToken('certificate.render'), useValue: queue },
    ],
  }).compile();

  return moduleRef.get(CertificateRenderQueueService);
}

describe('CertificateRenderQueueService', () => {
  it('enqueues under the certificate.render queue and render job name, attempts 5 exponential backoff', async () => {
    const add = vi.fn().mockResolvedValue({ id: CERT_ID });
    const queue = { getJob: vi.fn(async () => undefined), add };

    const service = await createService(queue);
    await service.enqueueRender(CERT_ID);

    expect(add).toHaveBeenCalledWith(
      'render',
      { certificateId: CERT_ID },
      expect.objectContaining({
        jobId: CERT_ID,
        attempts: 5,
        backoff: { type: 'exponential', delay: 2000 },
      }),
    );
  });

  it('is a no-op when a job with the same id already exists', async () => {
    const queue = {
      getJob: vi.fn(async () => ({ id: CERT_ID })),
      add: vi.fn(),
    };

    const service = await createService(queue);
    await service.enqueueRender(CERT_ID);

    expect(queue.add).not.toHaveBeenCalled();
  });

  it('treats duplicate jobId add errors as success', async () => {
    const queue = {
      getJob: vi.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce({ id: CERT_ID }),
      add: vi.fn(async () => {
        throw new Error(`Job ${CERT_ID} already exists`);
      }),
    };

    const service = await createService(queue);
    await expect(service.enqueueRender(CERT_ID)).resolves.toBeUndefined();
  });

  it('rethrows a non-duplicate add error', async () => {
    const queue = {
      getJob: vi.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined),
      add: vi.fn(async () => {
        throw new Error('redis connection refused');
      }),
    };

    const service = await createService(queue);
    await expect(service.enqueueRender(CERT_ID)).rejects.toThrow(/connection refused/);
  });
});
