import { describe, expect, it, vi } from 'vitest';

import { probeLibraryUrl } from './library-linkcheck-probe';

describe('probeLibraryUrl', () => {
  it('returns true for a 2xx HEAD response', async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 200 }));
    await expect(
      probeLibraryUrl('https://example.com/doc', { fetchFn, timeoutMs: 1000 }),
    ).resolves.toBe(true);
    expect(fetchFn).toHaveBeenCalledWith(
      'https://example.com/doc',
      expect.objectContaining({ method: 'HEAD' }),
    );
  });

  it('falls back to GET when HEAD returns 405', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 405 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    await expect(
      probeLibraryUrl('https://example.com/doc', { fetchFn, timeoutMs: 1000 }),
    ).resolves.toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(fetchFn.mock.calls[1]?.[1]).toMatchObject({ method: 'GET' });
  });

  it('returns false on network failure', async () => {
    const fetchFn = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    await expect(
      probeLibraryUrl('https://example.com/missing', { fetchFn, timeoutMs: 1000 }),
    ).resolves.toBe(false);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('returns false for 404', async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 404 }));
    await expect(
      probeLibraryUrl('https://example.com/gone', { fetchFn, timeoutMs: 1000 }),
    ).resolves.toBe(false);
  });
});
