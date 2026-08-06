import { describe, expect, it, vi } from 'vitest';

import type { SearchPort, SearchPortHit, SearchPortQuery, SearchPortResult } from './search.port';
import { encodeSearchOffsetCursor } from './search-cursor';
import { SearchRepository } from './search.repository';
import { SearchService } from './search.service';

function hit(entityId: string, kind: 'content' | 'library' = 'content'): SearchPortHit {
  return {
    kind,
    documentId: `${entityId}:uz`,
    entityId,
    locale: 'uz',
    rankingScore: 1,
  };
}

describe('SearchService degraded pagination', () => {
  it('re-queries fallback with the cursor offset instead of stopping at offset 0', async () => {
    const degradedBatch: SearchPortResult = {
      hits: [hit('a'), hit('b')],
      totalHits: 5,
      degraded: true,
    };
    const paged: SearchPortResult = {
      hits: [hit('c'), hit('d')],
      totalHits: 5,
      degraded: true,
    };

    const search = vi
      .fn()
      .mockResolvedValueOnce(degradedBatch)
      .mockResolvedValueOnce(paged);

    const searchPort: SearchPort = { search };
    const repository = {
      findTagIdBySlug: vi.fn(),
      loadPublishedContentByLocaleKeys: vi.fn(async () => new Map()),
      loadPublishedLibraryByLocaleKeys: vi.fn(async () => new Map()),
    } as unknown as SearchRepository;

    const service = new SearchService(searchPort, repository);

    const response = await service.search(
      { q: 'kitob', limit: 2, cursor: encodeSearchOffsetCursor(2) },
      'uz',
      undefined,
    );

    expect(search).toHaveBeenCalledTimes(2);
    const secondCall = search.mock.calls[1]![0] as SearchPortQuery;
    expect(secondCall.offset).toBe(2);
    expect(secondCall.limit).toBe(3);
    expect(response.meta.degraded).toBe(true);
    expect(response.data).toHaveLength(0);
  });
});
