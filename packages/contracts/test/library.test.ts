import { describe, expect, it } from 'vitest';

import {
  LIBRARY_ITEM_TYPES,
  createLibraryItemRequestSchema,
  libraryDetailResponseSchema,
  libraryListItemSchema,
  libraryListQuerySchema,
  libraryListResponseSchema,
  libraryMineItemSchema,
  libraryMineQuerySchema,
  libraryMineResponseSchema,
  patchLibraryItemRequestSchema,
} from '../src/index.js';

const validListItem = {
  id: '01927e1a-0000-7000-8000-000000000030',
  itemType: 'law',
  categoryId: '01927e1a-0000-7000-8000-000000000031',
  url: 'https://lex.uz/some-law',
  sourceName: 'lex.uz',
  authorName: null,
  publishedYear: 2019,
  contentLocale: 'uz',
  locale: 'uz',
  translationFallback: false,
  title: 'Mehnat kodeksi',
  description: 'Mehnat munosabatlarini tartibga soluvchi qonun',
  createdAt: '2026-08-04T10:00:00Z',
};

describe('libraryItemTypeSchema (via LIBRARY_ITEM_TYPES)', () => {
  it('mirrors the libraryItemTypeEnum value list exactly', () => {
    expect(LIBRARY_ITEM_TYPES).toEqual([
      'book',
      'article',
      'law',
      'norm',
      'post',
      'video',
      'course',
      'other',
    ]);
  });
});

describe('libraryListItemSchema', () => {
  it('parses a resolved list row', () => {
    const parsed = libraryListItemSchema.safeParse(validListItem);
    expect(parsed.success).toBe(true);
  });

  it('rejects an unrecognised itemType', () => {
    const parsed = libraryListItemSchema.safeParse({ ...validListItem, itemType: 'newspaper' });
    expect(parsed.success).toBe(false);
  });
});

describe('libraryListQuerySchema', () => {
  it('accepts every documented filter plus cursor and limit', () => {
    const parsed = libraryListQuerySchema.safeParse({
      itemType: 'book',
      categoryId: validListItem.categoryId,
      contentLocale: 'ru',
      q: 'mehnat',
      cursor: 'eyJvIjo0MH0',
      limit: 20,
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts no filters at all', () => {
    const parsed = libraryListQuerySchema.safeParse({});
    expect(parsed.success).toBe(true);
  });
});

describe('libraryListResponseSchema', () => {
  it('wraps list items with the shared cursor pagination meta', () => {
    const parsed = libraryListResponseSchema.safeParse({
      data: [validListItem],
      meta: { hasMore: false },
    });
    expect(parsed.success).toBe(true);
  });
});

describe('libraryDetailResponseSchema', () => {
  it('parses a detail response with ownership and link-check fields', () => {
    const parsed = libraryDetailResponseSchema.safeParse({
      ...validListItem,
      submittedBy: '01927e1a-0000-7000-8000-000000000032',
      lastCheckedAt: '2026-08-01T00:00:00Z',
      isReachable: true,
      updatedAt: '2026-08-04T10:00:00Z',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a detail response missing submittedBy', () => {
    const parsed = libraryDetailResponseSchema.safeParse({
      ...validListItem,
      lastCheckedAt: null,
      isReachable: null,
      updatedAt: '2026-08-04T10:00:00Z',
    });
    expect(parsed.success).toBe(false);
  });
});

describe('createLibraryItemRequestSchema', () => {
  it('accepts a minimal teacher submission', () => {
    const parsed = createLibraryItemRequestSchema.safeParse({
      itemType: 'law',
      categoryId: validListItem.categoryId,
      url: 'https://lex.uz/some-law',
      translations: { uz: { title: 'Mehnat kodeksi', description: 'Qisqacha mazmun' } },
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a translation entry missing description', () => {
    const parsed = createLibraryItemRequestSchema.safeParse({
      itemType: 'law',
      categoryId: validListItem.categoryId,
      url: 'https://lex.uz/some-law',
      translations: { uz: { title: 'Mehnat kodeksi' } },
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects a status field — status is always server-set to in_review', () => {
    const parsed = createLibraryItemRequestSchema.safeParse({
      itemType: 'law',
      categoryId: validListItem.categoryId,
      url: 'https://lex.uz/some-law',
      translations: { uz: { title: 'Mehnat kodeksi', description: 'Qisqacha mazmun' } },
      status: 'published',
    });
    expect(parsed.success).toBe(false);
  });
});

describe('patchLibraryItemRequestSchema', () => {
  it('accepts a partial update touching only the url', () => {
    const parsed = patchLibraryItemRequestSchema.safeParse({
      url: 'https://lex.uz/some-law-v2',
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts an empty patch', () => {
    const parsed = patchLibraryItemRequestSchema.safeParse({});
    expect(parsed.success).toBe(true);
  });
});

const validMineItem = {
  ...validListItem,
  submittedBy: '01927e1a-0000-7000-8000-000000000032',
  lastCheckedAt: null,
  isReachable: null,
  updatedAt: '2026-08-04T10:00:00Z',
  status: 'in_review',
  latestReview: null,
};

describe('libraryMineItemSchema', () => {
  it('parses a row with a null latestReview (never yet decided)', () => {
    const parsed = libraryMineItemSchema.safeParse(validMineItem);
    expect(parsed.success).toBe(true);
  });

  it('parses a row with a non-null latestReview', () => {
    const parsed = libraryMineItemSchema.safeParse({
      ...validMineItem,
      status: 'rejected',
      latestReview: {
        decision: 'rejected',
        reason: 'Broken link',
        createdAt: '2026-08-04T10:05:00Z',
      },
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a row missing status — public reads never carry it', () => {
    const withoutStatus: Record<string, unknown> = { ...validMineItem };
    delete withoutStatus['status'];
    const parsed = libraryMineItemSchema.safeParse(withoutStatus);
    expect(parsed.success).toBe(false);
  });

  it('rejects a row missing latestReview — never optional, only nullable', () => {
    const withoutLatestReview: Record<string, unknown> = { ...validMineItem };
    delete withoutLatestReview['latestReview'];
    const parsed = libraryMineItemSchema.safeParse(withoutLatestReview);
    expect(parsed.success).toBe(false);
  });
});

describe('libraryMineQuerySchema', () => {
  it('accepts cursor, limit and a locale override', () => {
    const parsed = libraryMineQuerySchema.safeParse({
      cursor: 'eyJvIjo0MH0',
      limit: 20,
      locale: 'ru',
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts no query at all', () => {
    const parsed = libraryMineQuerySchema.safeParse({});
    expect(parsed.success).toBe(true);
  });
});

describe('libraryMineResponseSchema', () => {
  it('wraps mine rows with the shared cursor pagination meta', () => {
    const parsed = libraryMineResponseSchema.safeParse({
      data: [validMineItem],
      meta: { hasMore: false },
    });
    expect(parsed.success).toBe(true);
  });
});
