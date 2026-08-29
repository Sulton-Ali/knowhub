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
    countReconciliationPoisoned: vi.fn().mockResolvedValue(0),
    recordIssuanceFailure: vi.fn().mockResolvedValue(undefined),
    clearIssuanceFailure: vi.fn().mockResolvedValue(undefined),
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

  // T8 third fix-pass MAJOR B — the durable poison-attempt counter's plumbing: passes
  // CERTIFICATE_RENDER_MAX_FAILURES through as the reconciliation exclusion threshold,
  // records a failure on a throw, and clears any prior failure row once issuance
  // finally succeeds.
  it('passes the shared max-failures threshold through to findAttemptsMissingCertificates', async () => {
    const { sweep, repository } = makeSweep();
    vi.mocked(repository.findAttemptsMissingCertificates).mockResolvedValue([]);
    vi.mocked(repository.findStaleUnrenderedIds).mockResolvedValue([]);

    await sweep.sweepOnce();

    expect(repository.findAttemptsMissingCertificates).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      expect.any(Number),
    );
  });

  it('records a durable issuance failure when issueForAttempt throws', async () => {
    const { sweep, repository, certificatesService } = makeSweep();
    vi.mocked(repository.findAttemptsMissingCertificates).mockResolvedValue(['attempt-bad']);
    vi.mocked(repository.findStaleUnrenderedIds).mockResolvedValue([]);
    vi.mocked(certificatesService.issueForAttempt).mockRejectedValue(new Error('boom'));

    await sweep.sweepOnce();

    expect(repository.recordIssuanceFailure).toHaveBeenCalledWith('attempt-bad', 'boom');
    expect(repository.clearIssuanceFailure).not.toHaveBeenCalled();
  });

  it('a failure to record the issuance failure does not stop the rest of the batch', async () => {
    const { sweep, repository, certificatesService } = makeSweep();
    vi.mocked(repository.findAttemptsMissingCertificates).mockResolvedValue([
      'attempt-bad',
      'attempt-good',
    ]);
    vi.mocked(repository.findStaleUnrenderedIds).mockResolvedValue([]);
    vi.mocked(certificatesService.issueForAttempt).mockImplementation(async (id: string) => {
      if (id === 'attempt-bad') {
        throw new Error('boom');
      }
      return {} as Certificate;
    });
    vi.mocked(repository.recordIssuanceFailure).mockRejectedValueOnce(new Error('db down'));

    await expect(sweep.sweepOnce()).resolves.toMatchObject({
      reconciledIssued: 1,
      reconciledFailed: 1,
    });
  });

  it('clears a prior durable issuance failure once issuance finally succeeds', async () => {
    const { sweep, repository, certificatesService } = makeSweep();
    vi.mocked(repository.findAttemptsMissingCertificates).mockResolvedValue(['attempt-1']);
    vi.mocked(repository.findStaleUnrenderedIds).mockResolvedValue([]);
    vi.mocked(certificatesService.issueForAttempt).mockResolvedValue({} as Certificate);

    await sweep.sweepOnce();

    expect(repository.clearIssuanceFailure).toHaveBeenCalledWith('attempt-1');
  });

  it('a failure to clear the issuance failure row does not fail the reconciliation itself', async () => {
    const { sweep, repository, certificatesService } = makeSweep();
    vi.mocked(repository.findAttemptsMissingCertificates).mockResolvedValue(['attempt-1']);
    vi.mocked(repository.findStaleUnrenderedIds).mockResolvedValue([]);
    vi.mocked(certificatesService.issueForAttempt).mockResolvedValue({} as Certificate);
    vi.mocked(repository.clearIssuanceFailure).mockRejectedValueOnce(new Error('db down'));

    await expect(sweep.sweepOnce()).resolves.toMatchObject({ reconciledIssued: 1 });
  });

  it('logs when countReconciliationPoisoned reports poisoned attempts, without throwing', async () => {
    const { sweep, repository } = makeSweep();
    vi.mocked(repository.findAttemptsMissingCertificates).mockResolvedValue([]);
    vi.mocked(repository.findStaleUnrenderedIds).mockResolvedValue([]);
    vi.mocked(repository.countReconciliationPoisoned).mockResolvedValue(2);

    await expect(sweep.sweepOnce()).resolves.toBeDefined();
    expect(repository.countReconciliationPoisoned).toHaveBeenCalled();
  });

  // T8 third fix-pass MINOR D — a throw in the reconciliation pass must not stop the
  // render pass from running that same tick.
  it('a throw in the reconciliation pass does not stop the render pass', async () => {
    const { sweep, repository, renderService } = makeSweep();
    vi.mocked(repository.findAttemptsMissingCertificates).mockRejectedValue(
      new Error('reconcile db down'),
    );
    vi.mocked(repository.findStaleUnrenderedIds).mockResolvedValue(['cert-1']);
    vi.mocked(renderService.render).mockResolvedValue(undefined);

    const result = await sweep.sweepOnce();

    expect(renderService.render).toHaveBeenCalledWith('cert-1');
    expect(result.succeeded).toBe(1);
    expect(result.reconciledFound).toBe(0);
    expect(result.reconciledIssued).toBe(0);
    expect(result.reconciledFailed).toBe(0);
  });
});

// T8 third fix-pass MINOR D — the render-half poison log and the new reconciliation
// poison log are each guarded individually; a throw in either must not stop the render
// pass from running that same tick.
describe('CertificateRenderSweepService.sweepOnce — poison-log resilience (MINOR D)', () => {
  it('a throw in countStalePoisoned does not stop the render pass', async () => {
    const { sweep, repository, renderService } = makeSweep();
    vi.mocked(repository.findStaleUnrenderedIds).mockResolvedValue(['cert-1']);
    vi.mocked(repository.countStalePoisoned).mockRejectedValue(new Error('count db down'));
    vi.mocked(renderService.render).mockResolvedValue(undefined);

    const result = await sweep.sweepOnce();

    expect(renderService.render).toHaveBeenCalledWith('cert-1');
    expect(result.succeeded).toBe(1);
  });

  it('a throw in countReconciliationPoisoned does not stop the render pass', async () => {
    const { sweep, repository, renderService } = makeSweep();
    vi.mocked(repository.findStaleUnrenderedIds).mockResolvedValue(['cert-1']);
    vi.mocked(repository.countReconciliationPoisoned).mockRejectedValue(
      new Error('count db down'),
    );
    vi.mocked(renderService.render).mockResolvedValue(undefined);

    const result = await sweep.sweepOnce();

    expect(renderService.render).toHaveBeenCalledWith('cert-1');
    expect(result.succeeded).toBe(1);
  });
});
