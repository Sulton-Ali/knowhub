import { Injectable } from '@nestjs/common';

import type { SearchPort, SearchPortHit, SearchPortQuery, SearchPortResult } from './search.port';
import { buildSearchDocumentId } from './search-document-id';
import { mergeFallbackHits, SearchRepository } from './search.repository';

@Injectable()
export class PostgresFallbackAdapter implements SearchPort {
  constructor(private readonly repository: SearchRepository) {}

  async search(query: SearchPortQuery): Promise<SearchPortResult> {
    const fetchLimit = query.offset + query.limit;
    const shared = {
      q: query.q,
      locale: query.locale,
      categoryId: query.categoryId,
      tagId: query.tagId,
      limit: fetchLimit,
      offset: 0,
    };

    const contentPromise =
      query.type === undefined || query.type === 'content'
        ? this.repository.searchContentFallback(shared)
        : Promise.resolve([]);
    const libraryPromise =
      query.type === undefined || query.type === 'library'
        ? this.repository.searchLibraryFallback(shared)
        : Promise.resolve([]);

    const [contentHits, libraryHits, contentCount, libraryCount] = await Promise.all([
      contentPromise,
      libraryPromise,
      query.type === undefined || query.type === 'content'
        ? this.repository.countContentFallback(shared)
        : Promise.resolve(0),
      query.type === undefined || query.type === 'library'
        ? this.repository.countLibraryFallback(shared)
        : Promise.resolve(0),
    ]);

    const merged = mergeFallbackHits(contentHits, libraryHits, query.limit, query.offset);
    const hits: SearchPortHit[] = merged.map((hit) => ({
      kind: hit.kind,
      documentId: buildSearchDocumentId(hit.entityId, hit.locale),
      entityId: hit.entityId,
      locale: hit.locale,
      rankingScore: hit.rankingScore,
    }));

    return {
      hits,
      totalHits: contentCount + libraryCount,
      degraded: true,
    };
  }
}
