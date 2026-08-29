import { describe, expect, it, vi } from 'vitest';

import { CertificateRenderRepository } from './certificate-render.repository';
import { CertificateRenderService } from './certificate-render.service';
import { CertificateRenderSweepService } from './certificate-render-sweep.service';

function makeSweep() {
  const repository = {
    findStaleUnrenderedIds: vi.fn(),
  } as unknown as CertificateRenderRepository;

  const renderService = {
    render: vi.fn(),
  } as unknown as CertificateRenderService;

  const sweep = new CertificateRenderSweepService(repository, renderService);
  return { sweep, repository, renderService };
}

describe('CertificateRenderSweepService.sweepOnce', () => {
  it('renders each candidate directly, in-process — not via the queue', async () => {
    const { sweep, repository, renderService } = makeSweep();
    vi.mocked(repository.findStaleUnrenderedIds).mockResolvedValue(['cert-1', 'cert-2']);
    vi.mocked(renderService.render).mockResolvedValue(undefined);

    const result = await sweep.sweepOnce();

    expect(renderService.render).toHaveBeenNthCalledWith(1, 'cert-1');
    expect(renderService.render).toHaveBeenNthCalledWith(2, 'cert-2');
    expect(result).toEqual({ found: 2, succeeded: 2, failed: 0 });
  });

  it('one failing certificate does not stop the rest of the batch', async () => {
    const { sweep, repository, renderService } = makeSweep();
    vi.mocked(repository.findStaleUnrenderedIds).mockResolvedValue(['cert-bad', 'cert-good']);
    vi.mocked(renderService.render).mockImplementation(async (id: string) => {
      if (id === 'cert-bad') {
        throw new Error('boom');
      }
    });

    const result = await sweep.sweepOnce();

    expect(renderService.render).toHaveBeenCalledWith('cert-good');
    expect(result).toEqual({ found: 2, succeeded: 1, failed: 1 });
  });

  it('returns found: 0 when nothing is due', async () => {
    const { sweep, repository, renderService } = makeSweep();
    vi.mocked(repository.findStaleUnrenderedIds).mockResolvedValue([]);

    const result = await sweep.sweepOnce();

    expect(renderService.render).not.toHaveBeenCalled();
    expect(result).toEqual({ found: 0, succeeded: 0, failed: 0 });
  });
});
