import { describe, expect, it, vi } from 'vitest';

import type { SearchPortQuery } from './search.port';
import { PostgresFallbackAdapter } from './postgres-fallback.adapter';
import type { SearchRepository } from './search.repository';

describe('PostgresFallbackAdapter', () => {
  it('does not query library when tagId is set and type is absent', async () => {
    const repository = {
      searchContentFallback: vi.fn(async () => []),
      searchLibraryFallback: vi.fn(async () => []),
      countContentFallback: vi.fn(async () => 0),
      countLibraryFallback: vi.fn(async () => 0),
    } as unknown as SearchRepository;

    const adapter = new PostgresFallbackAdapter(repository);

    const query: SearchPortQuery = {
      q: 'kitob',
      locale: 'uz',
      tagId: 'tag-1',
      limit: 10,
      offset: 0,
      highlight: false,
      authenticated: true,
    };

    await adapter.search(query);

    expect(repository.searchLibraryFallback).not.toHaveBeenCalled();
    expect(repository.countLibraryFallback).not.toHaveBeenCalled();
    expect(repository.searchContentFallback).toHaveBeenCalledWith(
      expect.objectContaining({ authenticated: true, tagId: 'tag-1' }),
    );
  });
});
