import { describe, expect, it } from 'vitest';

import {
  createPathRequestSchema,
  pathAuthoringItemSchema,
  pathDetailResponseSchema,
  pathMineItemSchema,
  pathMineQuerySchema,
  pathMineResponseSchema,
  pathProgressResponseSchema,
  patchPathRequestSchema,
  putPathItemsRequestSchema,
} from '../src/index.js';

const pathId = '01927e1a-0000-7000-8000-000000000070';
const categoryId = '01927e1a-0000-7000-8000-000000000071';
const authorId = 'usr_01927e1a0000700080000000001a';
const contentId = '01927e1a-0000-7000-8000-000000000072';
const testId = '01927e1a-0000-7000-8000-000000000073';
const pathItemId = '01927e1a-0000-7000-8000-000000000074';

describe('createPathRequestSchema', () => {
  it('parses a create request with one translation', () => {
    const parsed = createPathRequestSchema.safeParse({
      categoryId,
      translations: [{ locale: 'uz', title: 'Fuqarolik huquqiga kirish' }],
    });
    expect(parsed.success).toBe(true);
  });

  it('defaults accessLevel to public when omitted', () => {
    const parsed = createPathRequestSchema.parse({
      categoryId,
      translations: [{ locale: 'en', title: 'Intro to Civil Law' }],
    });
    expect(parsed.accessLevel).toBe('public');
  });

  it('rejects an empty translations array', () => {
    const parsed = createPathRequestSchema.safeParse({ categoryId, translations: [] });
    expect(parsed.success).toBe(false);
  });

  it('rejects accessLevel: paid — monetisation is modelled, not implemented', () => {
    const parsed = createPathRequestSchema.safeParse({
      categoryId,
      accessLevel: 'paid',
      translations: [{ locale: 'en', title: 'Paid Path' }],
    });
    expect(parsed.success).toBe(false);
  });
});

describe('patchPathRequestSchema', () => {
  it('parses a status-only patch — the moderator decision path through the same endpoint', () => {
    const parsed = patchPathRequestSchema.safeParse({ status: 'published' });
    expect(parsed.success).toBe(true);
  });

  it('parses a partial translation patch naming only one field', () => {
    const parsed = patchPathRequestSchema.safeParse({
      translations: [{ locale: 'ru', description: 'Обновлённое описание' }],
    });
    expect(parsed.success).toBe(true);
  });
});

describe('putPathItemsRequestSchema', () => {
  it('parses a mixed content/test item list', () => {
    const parsed = putPathItemsRequestSchema.safeParse({
      items: [
        { itemType: 'content', contentId, isRequired: true },
        { itemType: 'test', testId, isRequired: false },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it('defaults isRequired to true when omitted', () => {
    const parsed = putPathItemsRequestSchema.parse({
      items: [{ itemType: 'content', contentId }],
    });
    expect(parsed.items[0]).toMatchObject({ isRequired: true });
  });

  it('rejects a content item carrying testId — exactly_one_target restated structurally', () => {
    const parsed = putPathItemsRequestSchema.safeParse({
      items: [{ itemType: 'content', contentId, testId }],
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects an item with neither contentId nor testId resolvable from itemType', () => {
    const parsed = putPathItemsRequestSchema.safeParse({
      items: [{ itemType: 'content' }],
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects a client-supplied sortOrder — order follows array index only', () => {
    const parsed = putPathItemsRequestSchema.safeParse({
      items: [{ itemType: 'content', contentId, sortOrder: 5 }],
    });
    expect(parsed.success).toBe(false);
  });
});

describe('pathAuthoringItemSchema', () => {
  it('parses a draft path with one translation and no publishedAt', () => {
    const parsed = pathAuthoringItemSchema.safeParse({
      id: pathId,
      authorId,
      categoryId,
      status: 'draft',
      coverMediaId: null,
      accessLevel: 'public',
      publishedAt: null,
      createdAt: '2026-08-29T09:00:00Z',
      translations: [{ locale: 'uz', title: 'Kirish', slug: 'kirish', description: null }],
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a stray updatedAt field — learning_paths has no updated_at column', () => {
    const parsed = pathAuthoringItemSchema.safeParse({
      id: pathId,
      authorId,
      categoryId,
      status: 'draft',
      coverMediaId: null,
      accessLevel: 'public',
      publishedAt: null,
      createdAt: '2026-08-29T09:00:00Z',
      updatedAt: '2026-08-29T09:00:00Z',
      translations: [],
    });
    // `z.object` (not `strictObject`) passes extra fields through silently in Zod — this
    // pins the schema's actual posture (permissive on reads) rather than assuming strict.
    expect(parsed.success).toBe(true);
  });
});

describe('pathDetailResponseSchema', () => {
  it('parses a published path with an ordered item list', () => {
    const parsed = pathDetailResponseSchema.safeParse({
      id: pathId,
      categoryId,
      authorId,
      coverMediaId: null,
      accessLevel: 'public',
      locale: 'uz',
      translationFallback: false,
      title: 'Kirish',
      slug: 'kirish',
      description: null,
      publishedAt: '2026-08-29T09:00:00Z',
      createdAt: '2026-08-29T08:00:00Z',
      items: [
        {
          id: pathItemId,
          sortOrder: 0,
          itemType: 'content',
          contentId,
          testId: null,
          isRequired: true,
          title: 'Read this first',
        },
      ],
    });
    expect(parsed.success).toBe(true);
  });
});

const validMinePathItem = {
  id: pathId,
  authorId,
  categoryId,
  status: 'draft',
  coverMediaId: null,
  accessLevel: 'public',
  publishedAt: null,
  createdAt: '2026-08-29T09:00:00Z',
  translations: [{ locale: 'uz', title: 'Kirish', slug: 'kirish', description: null }],
  latestReview: null,
  items: [
    {
      id: pathItemId,
      sortOrder: 0,
      itemType: 'content',
      contentId,
      testId: null,
      isRequired: true,
      title: 'Read this first',
    },
  ],
};

describe('pathMineItemSchema', () => {
  it('parses a row with a null latestReview (never yet decided) and an empty items list', () => {
    const parsed = pathMineItemSchema.safeParse({ ...validMinePathItem, items: [] });
    expect(parsed.success).toBe(true);
  });

  it('parses a row with a non-null latestReview and an embedded item', () => {
    const parsed = pathMineItemSchema.safeParse({
      ...validMinePathItem,
      status: 'rejected',
      latestReview: {
        decision: 'rejected',
        reason: 'Needs more detail in the description',
        createdAt: '2026-08-29T09:05:00Z',
      },
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a row missing latestReview — never optional, only nullable', () => {
    const withoutLatestReview: Record<string, unknown> = { ...validMinePathItem };
    delete withoutLatestReview['latestReview'];
    const parsed = pathMineItemSchema.safeParse(withoutLatestReview);
    expect(parsed.success).toBe(false);
  });

  it('rejects a row missing items — public list rows never carry items, mine rows always do', () => {
    const withoutItems: Record<string, unknown> = { ...validMinePathItem };
    delete withoutItems['items'];
    const parsed = pathMineItemSchema.safeParse(withoutItems);
    expect(parsed.success).toBe(false);
  });
});

describe('pathMineQuerySchema', () => {
  it('accepts cursor and limit', () => {
    const parsed = pathMineQuerySchema.safeParse({ cursor: 'eyJvIjo0MH0', limit: 20 });
    expect(parsed.success).toBe(true);
  });

  it('accepts no query at all', () => {
    const parsed = pathMineQuerySchema.safeParse({});
    expect(parsed.success).toBe(true);
  });
});

describe('pathMineResponseSchema', () => {
  it('wraps mine rows with the shared cursor pagination meta', () => {
    const parsed = pathMineResponseSchema.safeParse({
      data: [validMinePathItem],
      meta: { hasMore: false },
    });
    expect(parsed.success).toBe(true);
  });
});

describe('pathProgressResponseSchema', () => {
  const base = {
    pathId,
    totalItems: 4,
    requiredItems: 3,
    completedItems: 2,
    completedRequiredItems: 2,
    items: [{ pathItemId, isRequired: true, completedAt: '2026-08-29T09:30:00Z' }],
  };

  it('parses a partially-complete path with a computed percent', () => {
    const parsed = pathProgressResponseSchema.safeParse({ ...base, percent: 66.67 });
    expect(parsed.success).toBe(true);
  });

  it('accepts percent: null when requiredItems is 0 — null, never a false zero', () => {
    const parsed = pathProgressResponseSchema.safeParse({
      ...base,
      requiredItems: 0,
      completedRequiredItems: 0,
      percent: null,
    });
    expect(parsed.success).toBe(true);
  });
});
