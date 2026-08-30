import { describe, expect, it } from 'vitest';

import {
  moveDraftItem,
  readPathBuilderCache,
  toDraftItem,
  toPutItemsRequest,
  writePathBuilderCache,
  type PathBuilderCacheEntry,
  type PathBuilderDraftItem,
} from './path-builder-cache';

function fakeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => map.clear(),
    key: () => null,
    length: 0,
  } as Storage;
}

const contentItem: PathBuilderDraftItem = {
  clientId: 'a',
  itemType: 'content',
  contentId: 'content-1',
  isRequired: true,
  title: 'A',
};
const testItemDraft: PathBuilderDraftItem = {
  clientId: 'b',
  itemType: 'test',
  testId: 'test-1',
  isRequired: false,
  title: 'B',
};

describe('toDraftItem', () => {
  it('maps a content PathItem row', () => {
    expect(
      toDraftItem({
        id: 'x',
        sortOrder: 0,
        itemType: 'content',
        contentId: 'content-9',
        testId: null,
        isRequired: true,
        title: 'Intro',
      }),
    ).toEqual({
      clientId: 'x',
      itemType: 'content',
      contentId: 'content-9',
      isRequired: true,
      title: 'Intro',
    });
  });

  it('maps a test PathItem row', () => {
    expect(
      toDraftItem({
        id: 'y',
        sortOrder: 1,
        itemType: 'test',
        contentId: null,
        testId: 'test-9',
        isRequired: false,
        title: 'Quiz',
      }),
    ).toEqual({
      clientId: 'y',
      itemType: 'test',
      testId: 'test-9',
      isRequired: false,
      title: 'Quiz',
    });
  });
});

describe('toPutItemsRequest', () => {
  it('produces the full-array replacement body, dropping the display title', () => {
    expect(toPutItemsRequest([contentItem, testItemDraft])).toEqual({
      items: [
        { itemType: 'content', contentId: 'content-1', isRequired: true },
        { itemType: 'test', testId: 'test-1', isRequired: false },
      ],
    });
  });

  it('preserves array order, which is what sets sortOrder server-side', () => {
    expect(toPutItemsRequest([testItemDraft, contentItem]).items.map((i) => i.itemType)).toEqual([
      'test',
      'content',
    ]);
  });
});

describe('moveDraftItem', () => {
  const items = [contentItem, testItemDraft, { ...contentItem, clientId: 'c', title: 'C' }];

  it('moves an item down one slot', () => {
    const next = moveDraftItem(items, 0, 1);
    expect(next.map((i) => i.clientId)).toEqual(['b', 'a', 'c']);
  });

  it('moves an item up one slot', () => {
    const next = moveDraftItem(items, 2, -1);
    expect(next.map((i) => i.clientId)).toEqual(['a', 'c', 'b']);
  });

  it('is a no-op moving the first item up', () => {
    const next = moveDraftItem(items, 0, -1);
    expect(next).toBe(items);
  });

  it('is a no-op moving the last item down', () => {
    const next = moveDraftItem(items, items.length - 1, 1);
    expect(next).toBe(items);
  });
});

describe('read/write PathBuilderCache', () => {
  const entry: PathBuilderCacheEntry = {
    path: {
      id: 'path-1',
      authorId: 'author-1',
      categoryId: 'cat-1',
      status: 'draft',
      coverMediaId: null,
      accessLevel: 'public',
      publishedAt: null,
      createdAt: '2026-08-30T00:00:00.000Z',
      translations: [{ locale: 'uz', title: 'Yo‘l', slug: 'yol', description: null }],
    },
    items: [contentItem],
  };

  it('round-trips through storage', () => {
    const storage = fakeStorage();
    writePathBuilderCache(storage, 'path-1', entry);
    expect(readPathBuilderCache(storage, 'path-1')).toEqual(entry);
  });

  it('returns null when nothing is cached for this id', () => {
    const storage = fakeStorage();
    expect(readPathBuilderCache(storage, 'missing')).toBeNull();
  });

  it('returns null for malformed JSON rather than throwing', () => {
    const storage = fakeStorage();
    storage.setItem('knowhub:path-builder:path-1', '{not json');
    expect(readPathBuilderCache(storage, 'path-1')).toBeNull();
  });

  it('returns null when the cached shape is missing the items array', () => {
    const storage = fakeStorage();
    storage.setItem('knowhub:path-builder:path-1', JSON.stringify({ path: entry.path }));
    expect(readPathBuilderCache(storage, 'path-1')).toBeNull();
  });
});
