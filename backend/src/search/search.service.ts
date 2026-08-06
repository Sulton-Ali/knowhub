import { Inject, Injectable } from '@nestjs/common';

import {
  searchPaginationMetaSchema,
  type LocaleCode,
  type SearchQuery,
  type SearchResponse,
} from '@knowhub/contracts';

import { clampCursorLimit } from '../http/cursor-pagination';
import { decodeSearchOffsetCursor, encodeSearchOffsetCursor } from './search-cursor';
import {
  SEARCH_PORT,
  type SearchPort,
  type SearchPortHit,
  type SearchPortQuery,
} from './search.port';
import {
  collectContentKeys,
  collectLibraryKeys,
  isSearchHitVisible,
  mapHydratedSearchResults,
} from './search-hydration';
import { SearchRepository } from './search.repository';

const MEILI_OVERFETCH_BATCH = 40;
const MEILI_OVERFETCH_MAX_ROUNDS = 8;

@Injectable()
export class SearchService {
  constructor(
    @Inject(SEARCH_PORT) private readonly searchPort: SearchPort,
    private readonly repository: SearchRepository,
  ) {}

  async search(
    query: SearchQuery,
    locale: LocaleCode,
    viewerUserId: string | undefined,
  ): Promise<SearchResponse> {
    const limit = clampCursorLimit(query.limit);
    const offset = decodeSearchOffsetCursor(query.cursor);

    let tagId: string | undefined;
    if (query.tag !== undefined && query.tag.trim().length > 0) {
      tagId = await this.repository.findTagIdBySlug(query.tag.trim());
      if (tagId === undefined) {
        return {
          data: [],
          meta: searchPaginationMetaSchema.parse({
            hasMore: false,
            totalHits: 0,
            degraded: false,
          }),
        };
      }
    }

    const authenticated = viewerUserId !== undefined;

    const baseQuery: Omit<SearchPortQuery, 'limit' | 'offset' | 'highlight'> = {
      q: query.q,
      locale,
      type: query.type,
      categoryId: query.categoryId,
      tagId,
      authenticated,
    };

    const { visibleHits, totalHits, degraded } = await this.collectVisibleHits({
      baseQuery,
      limit,
      offset,
      authenticated,
    });

    const pageHits = visibleHits.slice(0, limit);
    const hasMore = visibleHits.length > limit;

    const contentByKey = await this.repository.loadPublishedContentByLocaleKeys(
      collectContentKeys(pageHits),
      authenticated,
    );
    const libraryByKey = await this.repository.loadPublishedLibraryByLocaleKeys(
      collectLibraryKeys(pageHits),
    );

    const data = mapHydratedSearchResults({
      hits: pageHits,
      contentByKey,
      libraryByKey,
      includeHighlight: !degraded,
    });

    return {
      data,
      meta: searchPaginationMetaSchema.parse({
        hasMore,
        ...(hasMore ? { nextCursor: encodeSearchOffsetCursor(offset + limit) } : {}),
        totalHits,
        degraded,
      }),
    };
  }

  private async collectVisibleHits(options: {
    baseQuery: Omit<SearchPortQuery, 'limit' | 'offset' | 'highlight'>;
    limit: number;
    offset: number;
    authenticated: boolean;
  }): Promise<{ visibleHits: SearchPortHit[]; totalHits: number; degraded: boolean }> {
    const targetVisible = options.offset + options.limit + 1;
    const visible: SearchPortHit[] = [];
    let meiliOffset = 0;
    let totalHits = 0;
    let degraded = false;
    let rounds = 0;

    while (visible.length < targetVisible && rounds < MEILI_OVERFETCH_MAX_ROUNDS) {
      rounds += 1;
      const portResult = await this.searchPort.search({
        ...options.baseQuery,
        limit: MEILI_OVERFETCH_BATCH,
        offset: meiliOffset,
        highlight: true,
      });

      totalHits = portResult.totalHits;
      degraded = portResult.degraded;

      if (portResult.degraded) {
        const paged = await this.searchPort.search({
          ...options.baseQuery,
          limit: options.limit + 1,
          offset: options.offset,
          highlight: false,
        });
        return {
          visibleHits: paged.hits,
          totalHits: paged.totalHits,
          degraded: true,
        };
      }

      if (portResult.hits.length === 0) {
        break;
      }

      const contentByKey = await this.repository.loadPublishedContentByLocaleKeys(
        collectContentKeys(portResult.hits),
        options.authenticated,
      );
      const libraryByKey = await this.repository.loadPublishedLibraryByLocaleKeys(
        collectLibraryKeys(portResult.hits),
      );

      for (const hit of portResult.hits) {
        if (!isSearchHitVisible(hit, contentByKey, libraryByKey)) {
          continue;
        }
        visible.push(hit);
      }

      meiliOffset += portResult.hits.length;

      if (portResult.hits.length < MEILI_OVERFETCH_BATCH) {
        break;
      }
    }

    return {
      visibleHits: visible.slice(options.offset, options.offset + options.limit + 1),
      totalHits,
      degraded,
    };
  }
}
