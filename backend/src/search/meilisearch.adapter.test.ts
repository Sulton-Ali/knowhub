import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';

import { MeilisearchAdapter } from './meilisearch.adapter';
import type { SearchPortQuery } from './search.port';

function createAdapter(multiSearch: ReturnType<typeof vi.fn>): MeilisearchAdapter {
  const config = {
    get: vi.fn(() => 'knowhub'),
  } as unknown as ConfigService<{ MEILI_INDEX_PREFIX: string }, true>;
  return new MeilisearchAdapter({ multiSearch } as never, config);
}

function baseQuery(overrides: Partial<SearchPortQuery> = {}): SearchPortQuery {
  return {
    q: 'algebra',
    locale: 'uz',
    limit: 10,
    offset: 0,
    highlight: true,
    authenticated: false,
    ...overrides,
  };
}

describe('MeilisearchAdapter', () => {
  it('adds locale to Meili filter and requests ranking scores', async () => {
    const multiSearch = vi.fn(async () => ({
      results: [
        {
          indexUid: 'knowhub_content',
          estimatedTotalHits: 1,
          hits: [
            {
              id: 'c1:uz',
              _rankingScore: 0.9,
              _formatted: { title: '<em>Algebra</em>' },
            },
          ],
        },
        {
          indexUid: 'knowhub_library',
          estimatedTotalHits: 0,
          hits: [],
        },
      ],
    }));

    const adapter = createAdapter(multiSearch);
    await adapter.search(baseQuery());

    expect(multiSearch).toHaveBeenCalledWith(
      expect.objectContaining({
        queries: expect.arrayContaining([
          expect.objectContaining({
            indexUid: 'knowhub_content',
            filter: expect.stringContaining('locale = "uz"'),
            showRankingScore: true,
          }),
          expect.objectContaining({
            indexUid: 'knowhub_library',
            filter: expect.stringContaining('locale = "uz"'),
            showRankingScore: true,
          }),
        ]),
      }),
    );
  });

  it('skips the library index when tagId is set and type is absent', async () => {
    const multiSearch = vi.fn(async () => ({
      results: [
        {
          indexUid: 'knowhub_content',
          estimatedTotalHits: 0,
          hits: [],
        },
      ],
    }));

    const adapter = createAdapter(multiSearch);
    await adapter.search(baseQuery({ tagId: 'tag-uuid' }));

    expect(multiSearch).toHaveBeenCalledWith({
      queries: [
        expect.objectContaining({
          indexUid: 'knowhub_content',
          filter: expect.stringContaining('tagIds = "tag-uuid"'),
        }),
      ],
    });
  });
});
