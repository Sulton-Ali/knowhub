import type { Job } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';

import { CertificateRenderSweepProcessor } from './certificate-render-sweep.processor';
import type { CertificateRenderSweepJobPayload } from './certificate-render.job';
import type { CertificateRenderSweepService } from './certificate-render-sweep.service';

function makeJob(data: CertificateRenderSweepJobPayload): Job<CertificateRenderSweepJobPayload> {
  return { id: 'job-1', data } as Job<CertificateRenderSweepJobPayload>;
}

describe('CertificateRenderSweepProcessor', () => {
  it('calls sweepOnce for a tick', async () => {
    const sweepOnce = vi.fn(async () => ({
      found: 0,
      succeeded: 0,
      failed: 0,
      reconciledFound: 0,
      reconciledIssued: 0,
      reconciledFailed: 0,
    }));
    const service = { sweepOnce } as unknown as CertificateRenderSweepService;
    const processor = new CertificateRenderSweepProcessor(service);

    await processor.process(makeJob({}));

    expect(sweepOnce).toHaveBeenCalledOnce();
  });
});
