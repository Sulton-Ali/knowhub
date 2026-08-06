import { describe, expect, it, vi } from 'vitest';

import type { LibraryLinkProbePort } from './library-linkcheck.port';
import { LibraryLinkcheckService } from './library-linkcheck.service';
import type { LibraryRepository } from './library.repository';

describe('LibraryLinkcheckService', () => {
  it('marks reachable URLs and sets last_checked_at', async () => {
    const listItemsForLinkCheck = vi.fn(async () => [
      { id: '11111111-1111-4111-8111-111111111111', url: 'https://example.com/ok' },
    ]);
    const setLinkCheckResult = vi.fn(async () => undefined);
    const repository = {
      listItemsForLinkCheck,
      setLinkCheckResult,
    } as unknown as LibraryRepository;
    const probe: LibraryLinkProbePort = {
      probe: vi.fn(async () => true),
    };

    const service = new LibraryLinkcheckService(repository, probe);
    const result = await service.runSweep();

    expect(result.checked).toBe(1);
    expect(setLinkCheckResult).toHaveBeenCalledWith(
      '11111111-1111-4111-8111-111111111111',
      true,
      expect.any(Date),
    );
  });

  it('marks failed probes unreachable and still sets last_checked_at', async () => {
    const listItemsForLinkCheck = vi.fn(async () => [
      { id: '22222222-2222-4222-8222-222222222222', url: 'https://example.com/down' },
    ]);
    const setLinkCheckResult = vi.fn(async () => undefined);
    const repository = {
      listItemsForLinkCheck,
      setLinkCheckResult,
    } as unknown as LibraryRepository;
    const probe: LibraryLinkProbePort = {
      probe: vi.fn(async () => false),
    };

    const service = new LibraryLinkcheckService(repository, probe);
    await service.runSweep();

    expect(setLinkCheckResult).toHaveBeenCalledWith(
      '22222222-2222-4222-8222-222222222222',
      false,
      expect.any(Date),
    );
  });

  it('marks unreachable when probe throws', async () => {
    const listItemsForLinkCheck = vi.fn(async () => [
      { id: '33333333-3333-4333-8333-333333333333', url: 'https://example.com/boom' },
    ]);
    const setLinkCheckResult = vi.fn(async () => undefined);
    const repository = {
      listItemsForLinkCheck,
      setLinkCheckResult,
    } as unknown as LibraryRepository;
    const probe: LibraryLinkProbePort = {
      probe: vi.fn(async () => {
        throw new Error('timeout');
      }),
    };

    const service = new LibraryLinkcheckService(repository, probe);
    await service.runSweep();

    expect(setLinkCheckResult).toHaveBeenCalledWith(
      '33333333-3333-4333-8333-333333333333',
      false,
      expect.any(Date),
    );
  });
});
