import { describe, expect, it } from 'vitest';

import { buildSearchDocumentId, parseSearchDocumentId } from './search-document-id';
import { isSearchHitVisible, mapHydratedSearchResults } from './search-hydration';
import type { SearchPortHit } from './search.port';
import { contentLocaleKey, type ContentSearchRow } from './search.repository';

describe('parseSearchDocumentId', () => {
  it('parses entity UUID and locale with underscore separator', () => {
    const entityId = '0192a1b2-c3d4-7890-abcd-ef1234567890';
    const id = buildSearchDocumentId(entityId, 'uz');
    expect(parseSearchDocumentId(id)).toEqual({ entityId, locale: 'uz' });
  });

  it('rejects invalid ids', () => {
    expect(parseSearchDocumentId('not-a-uuid_uz')).toBeUndefined();
    expect(parseSearchDocumentId('0192a1b2-c3d4-7890-abcd-ef1234567890')).toBeUndefined();
  });
});

describe('isSearchHitVisible', () => {
  const entityId = '0192a1b2-c3d4-7890-abcd-ef1234567890';
  const hit: SearchPortHit = {
    kind: 'content',
    documentId: buildSearchDocumentId(entityId, 'uz'),
    entityId,
    locale: 'uz',
    rankingScore: 1,
  };

  it('drops hits missing from Postgres hydration', () => {
    expect(isSearchHitVisible(hit, new Map(), new Map())).toBe(false);

    const row: ContentSearchRow = {
      contentId: entityId,
      locale: 'uz',
      type: 'post',
      title: 'Title',
      summary: null,
      slug: 'title',
    };
    const map = new Map([[contentLocaleKey(entityId, 'uz'), row]]);
    expect(isSearchHitVisible(hit, map, new Map())).toBe(true);
  });
});

describe('mapHydratedSearchResults', () => {
  it('omits highlight when degraded', () => {
    const entityId = '0192a1b2-c3d4-7890-abcd-ef1234567890';
    const hit: SearchPortHit = {
      kind: 'content',
      documentId: buildSearchDocumentId(entityId, 'uz'),
      entityId,
      locale: 'uz',
      rankingScore: 1,
      highlightTitle: 'Kitob',
    };
    const row: ContentSearchRow = {
      contentId: entityId,
      locale: 'uz',
      type: 'post',
      title: 'Kitob',
      summary: null,
      slug: 'kitob',
    };
    const results = mapHydratedSearchResults({
      hits: [hit],
      contentByKey: new Map([[contentLocaleKey(entityId, 'uz'), row]]),
      libraryByKey: new Map(),
      includeHighlight: false,
    });
    expect(results[0]).not.toHaveProperty('highlight');
  });
});
