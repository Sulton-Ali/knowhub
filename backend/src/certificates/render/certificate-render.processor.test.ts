import type { Job } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';

import { CertificateRenderProcessor } from './certificate-render.processor';
import type { CertificateRenderJobPayload } from './certificate-render.job';
import type { CertificateRenderService } from './certificate-render.service';

const CERT_ID = '660e8400-e29b-41d4-a716-446655440000';

function makeJob(data: CertificateRenderJobPayload): Job<CertificateRenderJobPayload> {
  return { id: 'job-1', data } as Job<CertificateRenderJobPayload>;
}

describe('CertificateRenderProcessor', () => {
  it('calls render with the job payload’s certificateId', async () => {
    const render = vi.fn(async () => undefined);
    const service = { render } as unknown as CertificateRenderService;
    const processor = new CertificateRenderProcessor(service);

    await processor.process(makeJob({ certificateId: CERT_ID }));

    expect(render).toHaveBeenCalledWith(CERT_ID);
  });

  it('rejects a non-UUID certificateId instead of calling render', async () => {
    const render = vi.fn(async () => undefined);
    const service = { render } as unknown as CertificateRenderService;
    const processor = new CertificateRenderProcessor(service);
    const badJob = {
      id: 'job-2',
      data: { certificateId: 'not-a-uuid' },
    } as unknown as Job<CertificateRenderJobPayload>;

    await expect(processor.process(badJob)).rejects.toThrow();
    expect(render).not.toHaveBeenCalled();
  });
});
