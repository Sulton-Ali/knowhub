import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from '../config/env.schema';
import { meiliIndexUid } from './index-settings';
import { MEILISEARCH_CLIENT, type MeilisearchClient } from './meilisearch.client';
import { parseSearchDocumentId } from './search-document-id';
import type { SearchPort, SearchPortHit, SearchPortQuery, SearchPortResult } from './search.port';

function escapeMeiliFilterValue(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
}

function buildCategoryFilter(categoryId: string): string {
  return `categoryId = "${escapeMeiliFilterValue(categoryId)}"`;
}

function buildTagFilter(tagId: string): string {
  return `tagIds = "${escapeMeiliFilterValue(tagId)}"`;
}

function buildLocaleFilter(locale: string): string {
  return `locale = "${escapeMeiliFilterValue(locale)}"`;
}

function combineFilters(parts: string[]): string | undefined {
  const filtered = parts.filter((part) => part.length > 0);
  if (filtered.length === 0) {
    return undefined;
  }
  return filtered.join(' AND ');
}

function readRankingScore(hit: Record<string, unknown>): number {
  const score = hit['_rankingScore'];
  if (typeof score === 'number' && Number.isFinite(score)) {
    return score;
  }
  return 0;
}

function readHighlightTitle(hit: Record<string, unknown>): string | undefined {
  const formatted = hit['_formatted'];
  if (typeof formatted !== 'object' || formatted === null || Array.isArray(formatted)) {
    return undefined;
  }
  const title = (formatted as Record<string, unknown>)['title'];
  return typeof title === 'string' ? title : undefined;
}

@Injectable()
export class MeilisearchAdapter implements SearchPort {
  constructor(
    @Inject(MEILISEARCH_CLIENT) private readonly client: MeilisearchClient,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async search(query: SearchPortQuery): Promise<SearchPortResult> {
    const prefix = this.config.get('MEILI_INDEX_PREFIX', { infer: true });
    const queries: {
      indexUid: string;
      q: string;
      limit: number;
      offset: number;
      filter?: string;
      attributesToHighlight?: string[];
      showRankingScore: boolean;
    }[] = [];

    const sharedFilters: string[] = [buildLocaleFilter(query.locale)];
    if (query.categoryId !== undefined) {
      sharedFilters.push(buildCategoryFilter(query.categoryId));
    }

    const includeLibrary =
      query.type === 'library' ||
      (query.type === undefined && query.tagId === undefined);

    const fetchCount = query.offset + query.limit;

    if (query.type === undefined || query.type === 'content') {
      const contentFilters = [...sharedFilters];
      if (query.tagId !== undefined) {
        contentFilters.push(buildTagFilter(query.tagId));
      }
      queries.push({
        indexUid: meiliIndexUid(prefix, 'content'),
        q: query.q,
        limit: fetchCount,
        offset: 0,
        filter: combineFilters(contentFilters),
        showRankingScore: true,
        ...(query.highlight ? { attributesToHighlight: ['title', 'summary'] } : {}),
      });
    }

    if (includeLibrary) {
      queries.push({
        indexUid: meiliIndexUid(prefix, 'library'),
        q: query.q,
        limit: fetchCount,
        offset: 0,
        filter: combineFilters(sharedFilters),
        showRankingScore: true,
        ...(query.highlight ? { attributesToHighlight: ['title'] } : {}),
      });
    }

    const response = await this.client.multiSearch({ queries });
    const hits: SearchPortHit[] = [];
    let totalHits = 0;

    for (const result of response.results) {
      const indexUid = result.indexUid ?? '';
      const kind = indexUid.endsWith('_library') ? ('library' as const) : ('content' as const);
      totalHits += result.estimatedTotalHits ?? result.hits.length;

      for (const rawHit of result.hits) {
        if (typeof rawHit !== 'object' || rawHit === null) {
          continue;
        }
        const hit = rawHit as Record<string, unknown>;
        const documentId = typeof hit['id'] === 'string' ? hit['id'] : undefined;
        if (documentId === undefined) {
          continue;
        }
        const parsed = parseSearchDocumentId(documentId);
        if (parsed === undefined) {
          continue;
        }
        hits.push({
          kind,
          documentId,
          entityId: parsed.entityId,
          locale: parsed.locale,
          rankingScore: readRankingScore(hit),
          highlightTitle: readHighlightTitle(hit),
        });
      }
    }

    const localeFiltered = hits.filter((hit) => hit.locale === query.locale);

    localeFiltered.sort((a, b) => {
      if (b.rankingScore !== a.rankingScore) {
        return b.rankingScore - a.rankingScore;
      }
      return b.documentId.localeCompare(a.documentId);
    });

    const windowEnd = query.offset + query.limit;
    return {
      hits: localeFiltered.slice(query.offset, windowEnd),
      totalHits,
      degraded: false,
    };
  }
}
