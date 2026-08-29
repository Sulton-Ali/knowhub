import { describe, expect, it, vi } from 'vitest';

import type { Certificate } from '@knowhub/contracts';

import type { CertificatesService } from '../certificates.service';
import { CertificateRenderRepository } from './certificate-render.repository';
import { CertificateRenderService } from './certificate-render.service';
import { CertificateRenderSweepService } from './certificate-render-sweep.service';

function makeSweep() {
  const repository = {
    findStaleUnrenderedIds: vi.fn(),
    countStalePoisoned: vi.fn().mockResolvedValue(0),
    recordRenderFailure: vi.fn().mockResolvedValue(undefined),
    findAttemptsMissingCertificates: vi.fn().mockResolvedValue([]),
  } as unknown as CertificateRenderRepository;

  const renderService = {
    render: vi.fn(),
  } as unknown as CertificateRenderService;

  const certificatesService = {
    issueForAttempt: vi.fn(),
  } as unknown as CertificatesService;

  const sweep = new CertificateRenderSweepService(repository, renderService, certificatesService);
  return { sweep, repository, renderService, certificatesService };
}

describe('CertificateRenderSweepService.sweepOnce — render pass', () => {
  it('renders each candidate directly, in-process — not via the queue', async () => {
    const { sweep, repository, renderService } = makeSweep();
    vi.mocked(repository.findStaleUnrenderedIds).mockResolvedValue(['cert-1', 'cert-2']);
    vi.mocked(renderService.render).mockResolvedValue(undefined);

    const result = await sweep.sweepOnce();

    expect(renderService.render).toHaveBeenNthCalledWith(1, 'cert-1');
    expect(renderService.render).toHaveBeenNthCalledWith(2, 'cert-2');
    expect(result).toEqual({
      found: 2,
      succeeded: 2,
      failed: 0,
      reconciledFound: 0,
      reconciledIssued: 0,
      reconciledFailed: 0,
    });
  });

  it('one failing certificate does not stop the rest of the batch, and records the failure', async () => {
    const { sweep, repository, renderService } = makeSweep();
    vi.mocked(repository.findStaleUnrenderedIds).mockResolvedValue(['cert-bad', 'cert-good']);
    vi.mocked(renderService.render).mockImplementation(async (id: string) => {
      if (id === 'cert-bad') {
        throw new Error('boom');
      }
    });

    const result = await sweep.sweepOnce();

    expect(renderService.render).toHaveBeenCalledWith('cert-good');
    expect(result.found).toBe(2);
    expect(result.succeeded).toBe(1);
    expect(result.failed).toBe(1);
    expect(repository.recordRenderFailure).toHaveBeenCalledWith('cert-bad', 'boom');
  });

  it('a failure recording itself failing does not stop the batch either', async () => {
    const { sweep, repository, renderService } = makeSweep();
    vi.mocked(repository.findStaleUnrenderedIds).mockResolvedValue(['cert-bad', 'cert-good']);
    vi.mocked(renderService.render).mockImplementation(async (id: string) => {
      if (id === 'cert-bad') {
        throw new Error('boom');
      }
    });
    vi.mocked(repository.recordRenderFailure).mockRejectedValueOnce(new Error('db down'));

    await expect(sweep.sweepOnce()).resolves.toMatchObject({ succeeded: 1, failed: 1 });
  });

  it('returns found: 0 when nothing is due', async () => {
    const { sweep, repository, renderService } = makeSweep();
    vi.mocked(repository.findStaleUnrenderedIds).mockResolvedValue([]);

    const result = await sweep.sweepOnce();

    expect(renderService.render).not.toHaveBeenCalled();
    expect(result.found).toBe(0);
    expect(result.succeeded).toBe(0);
    expect(result.failed).toBe(0);
  });

  it('passes CERTIFICATE_RENDER_MAX_FAILURES through to findStaleUnrenderedIds', async () => {
    const { sweep, repository } = makeSweep();
    vi.mocked(repository.findStaleUnrenderedIds).mockResolvedValue([]);

    await sweep.sweepOnce();

    expect(repository.findStaleUnrenderedIds).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      expect.any(Number),
    );
  });

  it('logs when countStalePoisoned reports poisoned rows, without throwing', async () => {
    const { sweep, repository } = makeSweep();
    vi.mocked(repository.findStaleUnrenderedIds).mockResolvedValue([]);
    vi.mocked(repository.countStalePoisoned).mockResolvedValue(3);

    await expect(sweep.sweepOnce()).resolves.toBeDefined();
    expect(repository.countStalePoisoned).toHaveBeenCalled();
  });
});

describe('CertificateRenderSweepService.sweepOnce — reconciliation pass', () => {
  it('issues a certificate for each attempt missing one, before the render pass results are shaped', async () => {
    const { sweep, repository, certificatesService } = makeSweep();
    vi.mocked(repository.findAttemptsMissingCertificates).mockResolvedValue([
      'attempt-1',
      'attempt-2',
    ]);
    vi.mocked(repository.findStaleUnrenderedIds).mockResolvedValue([]);
    vi.mocked(certificatesService.issueForAttempt).mockResolvedValue({} as Certificate);

    const result = await sweep.sweepOnce();

    expect(certificatesService.issueForAttempt).toHaveBeenNthCalledWith(1, 'attempt-1');
    expect(certificatesService.issueForAttempt).toHaveBeenNthCalledWith(2, 'attempt-2');
    expect(result.reconciledFound).toBe(2);
    expect(result.reconciledIssued).toBe(2);
    expect(result.reconciledFailed).toBe(0);
  });

  it('one failing reconciliation candidate does not stop the rest of that batch, or the render pass', async () => {
    const { sweep, repository, certificatesService, renderService } = makeSweep();
    vi.mocked(repository.findAttemptsMissingCertificates).mockResolvedValue([
      'attempt-bad',
      'attempt-good',
    ]);
    vi.mocked(certificatesService.issueForAttempt).mockImplementation(async (id: string) => {
      if (id === 'attempt-bad') {
        throw new Error('boom');
      }
      return {} as Certificate;
    });
    vi.mocked(repository.findStaleUnrenderedIds).mockResolvedValue(['cert-1']);
    vi.mocked(renderService.render).mockResolvedValue(undefined);

    const result = await sweep.sweepOnce();

    expect(certificatesService.issueForAttempt).toHaveBeenCalledWith('attempt-good');
    expect(result.reconciledFound).toBe(2);
    expect(result.reconciledIssued).toBe(1);
    expect(result.reconciledFailed).toBe(1);
    expect(result.succeeded).toBe(1);
  });

  it('does nothing on the reconciliation pass when nothing is missing', async () => {
    const { sweep, repository, certificatesService } = makeSweep();
    vi.mocked(repository.findAttemptsMissingCertificates).mockResolvedValue([]);
    vi.mocked(repository.findStaleUnrenderedIds).mockResolvedValue([]);

    const result = await sweep.sweepOnce();

    expect(certificatesService.issueForAttempt).not.toHaveBeenCalled();
    expect(result.reconciledFound).toBe(0);
    expect(result.reconciledIssued).toBe(0);
    expect(result.reconciledFailed).toBe(0);
  });
});
