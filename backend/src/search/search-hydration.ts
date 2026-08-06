import type {
  LocaleCode,
  SearchContentResult,
  SearchLibraryResult,
  SearchResult,
} from '@knowhub/contracts';

import type { SearchPortHit } from './search.port';
import {
  contentLocaleKey,
  libraryLocaleKey,
  type ContentSearchRow,
  type LibrarySearchRow,
} from './search.repository';

export function mapHydratedSearchResults(options: {
  hits: SearchPortHit[];
  contentByKey: Map<string, ContentSearchRow>;
  libraryByKey: Map<string, LibrarySearchRow>;
  includeHighlight: boolean;
}): SearchResult[] {
  const results: SearchResult[] = [];

  for (const hit of options.hits) {
    if (hit.kind === 'content') {
      const row = options.contentByKey.get(contentLocaleKey(hit.entityId, hit.locale));
      if (row === undefined) {
        continue;
      }
      const mapped: SearchContentResult = {
        kind: 'content',
        id: row.contentId,
        type: row.type,
        title: row.title,
        summary: row.summary,
        slug: row.slug,
        locale: row.locale,
        ...(options.includeHighlight && hit.highlightTitle !== undefined
          ? { highlight: hit.highlightTitle }
          : {}),
      };
      results.push(mapped);
      continue;
    }

    const row = options.libraryByKey.get(libraryLocaleKey(hit.entityId, hit.locale));
    if (row === undefined) {
      continue;
    }
    const mapped: SearchLibraryResult = {
      kind: 'library',
      id: row.libraryItemId,
      itemType: row.itemType,
      title: row.title,
      url: row.url,
      ...(options.includeHighlight && hit.highlightTitle !== undefined
        ? { highlight: hit.highlightTitle }
        : {}),
    };
    results.push(mapped);
  }

  return results;
}

export function collectContentKeys(
  hits: SearchPortHit[],
): { contentId: string; locale: LocaleCode }[] {
  const keys: { contentId: string; locale: LocaleCode }[] = [];
  for (const hit of hits) {
    if (hit.kind === 'content') {
      keys.push({ contentId: hit.entityId, locale: hit.locale });
    }
  }
  return keys;
}

export function isSearchHitVisible(
  hit: SearchPortHit,
  contentByKey: Map<string, ContentSearchRow>,
  libraryByKey: Map<string, LibrarySearchRow>,
): boolean {
  if (hit.kind === 'content') {
    return contentByKey.has(contentLocaleKey(hit.entityId, hit.locale));
  }
  return libraryByKey.has(libraryLocaleKey(hit.entityId, hit.locale));
}

export function collectLibraryKeys(
  hits: SearchPortHit[],
): { libraryItemId: string; locale: LocaleCode }[] {
  const keys: { libraryItemId: string; locale: LocaleCode }[] = [];
  for (const hit of hits) {
    if (hit.kind === 'library') {
      keys.push({ libraryItemId: hit.entityId, locale: hit.locale });
    }
  }
  return keys;
}
