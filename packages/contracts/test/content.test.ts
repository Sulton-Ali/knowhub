import { describe, expect, it } from 'vitest';

import {
  contentDetailResponseSchema,
  contentAuthoringDetailResponseSchema,
  contentDiffResponseSchema,
  contentListItemSchema,
  contentListQuerySchema,
  contentListResponseSchema,
  contentMineQuerySchema,
  contentMineResponseSchema,
  contentAuthoringItemSchema,
  contentPublicCoverSchema,
  createContentRequestSchema,
  patchContentRequestSchema,
  upsertTranslationRequestSchema,
} from '../src/index.js';

const validUpsertTranslation = {
  title: 'Salom, dunyo',
  slug: 'salom-dunyo',
  summary: 'Qisqacha mazmun',
  bodyJson: { type: 'doc', content: [] },
};

const validContentDetail = {
  id: '01927e1a-0000-7000-8000-000000000001',
  type: 'post',
  status: 'published',
  categoryId: '01927e1a-0000-7000-8000-000000000002',
  authorId: '01927e1a-0000-7000-8000-000000000003',
  coverMediaId: null,
  videoProvider: null,
  videoUrl: null,
  videoId: null,
  videoDurationSeconds: null,
  accessLevel: 'public',
  originalLocale: 'uz',
  locale: 'uz',
  translationFallback: false,
  title: 'Salom, dunyo',
  slug: 'salom-dunyo',
  summary: 'Qisqacha mazmun',
  bodyHtml: '<p>Salom</p>',
  readingTimeMinutes: 3,
  viewCount: 0,
  publishedAt: '2026-08-04T10:00:00Z',
  gallery: [],
};

describe('upsertTranslationRequestSchema', () => {
  it('accepts a valid translation payload with opaque bodyJson', () => {
    const parsed = upsertTranslationRequestSchema.safeParse(validUpsertTranslation);
    expect(parsed.success).toBe(true);
  });

  it('accepts arbitrary ProseMirror node/mark shapes in bodyJson without inspecting them', () => {
    const parsed = upsertTranslationRequestSchema.safeParse({
      ...validUpsertTranslation,
      bodyJson: { type: 'doc', content: [{ type: 'anythingAtAll', attrs: { x: 1 } }] },
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a payload carrying bodyHtml — HTML is never a client input (ADR-005)', () => {
    const parsed = upsertTranslationRequestSchema.safeParse({
      ...validUpsertTranslation,
      bodyHtml: '<script>alert(1)</script>',
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects a missing bodyJson', () => {
    const withoutBody: Record<string, unknown> = { ...validUpsertTranslation };
    delete withoutBody.bodyJson;
    const parsed = upsertTranslationRequestSchema.safeParse(withoutBody);
    expect(parsed.success).toBe(false);
  });

  it('rejects an empty title', () => {
    const parsed = upsertTranslationRequestSchema.safeParse({
      ...validUpsertTranslation,
      title: '',
    });
    expect(parsed.success).toBe(false);
  });

  it('accepts an omitted slug', () => {
    const withoutSlug: Record<string, unknown> = { ...validUpsertTranslation };
    delete withoutSlug.slug;
    const parsed = upsertTranslationRequestSchema.safeParse(withoutSlug);
    expect(parsed.success).toBe(true);
  });
});

describe('createContentRequestSchema', () => {
  it('accepts a minimal post payload', () => {
    const parsed = createContentRequestSchema.safeParse({
      type: 'post',
      categoryId: '01927e1a-0000-7000-8000-000000000002',
      originalLocale: 'uz',
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts a video payload with a videoUrl', () => {
    const parsed = createContentRequestSchema.safeParse({
      type: 'video',
      categoryId: '01927e1a-0000-7000-8000-000000000002',
      originalLocale: 'ru',
      videoUrl: 'https://www.youtube.com/watch?v=abc123',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects an unrecognised content type', () => {
    const parsed = createContentRequestSchema.safeParse({
      type: 'article',
      categoryId: '01927e1a-0000-7000-8000-000000000002',
      originalLocale: 'uz',
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects bodyHtml — creation never accepts rendered content', () => {
    const parsed = createContentRequestSchema.safeParse({
      type: 'post',
      categoryId: '01927e1a-0000-7000-8000-000000000002',
      originalLocale: 'uz',
      bodyHtml: '<p>x</p>',
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects a video payload without a videoUrl — backs the video_fields_present CHECK', () => {
    const parsed = createContentRequestSchema.safeParse({
      type: 'video',
      categoryId: '01927e1a-0000-7000-8000-000000000002',
      originalLocale: 'ru',
    });
    expect(parsed.success).toBe(false);
  });

  it('accepts a non-video type without a videoUrl', () => {
    const parsed = createContentRequestSchema.safeParse({
      type: 'photo_gallery',
      categoryId: '01927e1a-0000-7000-8000-000000000002',
      originalLocale: 'uz',
    });
    expect(parsed.success).toBe(true);
  });

  it('defaults accessLevel to public when omitted', () => {
    const parsed = createContentRequestSchema.safeParse({
      type: 'post',
      categoryId: '01927e1a-0000-7000-8000-000000000002',
      originalLocale: 'uz',
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.accessLevel).toBe('public');
  });

  it('accepts an explicit registered accessLevel', () => {
    const parsed = createContentRequestSchema.safeParse({
      type: 'post',
      categoryId: '01927e1a-0000-7000-8000-000000000002',
      originalLocale: 'uz',
      accessLevel: 'registered',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects accessLevel: paid — monetisation is modelled, not implemented (owner decision 2026-08-05)', () => {
    const parsed = createContentRequestSchema.safeParse({
      type: 'post',
      categoryId: '01927e1a-0000-7000-8000-000000000002',
      originalLocale: 'uz',
      accessLevel: 'paid',
    });
    expect(parsed.success).toBe(false);
  });
});

describe('patchContentRequestSchema', () => {
  it('accepts a partial update', () => {
    const parsed = patchContentRequestSchema.safeParse({
      categoryId: '01927e1a-0000-7000-8000-000000000002',
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts an empty patch', () => {
    const parsed = patchContentRequestSchema.safeParse({});
    expect(parsed.success).toBe(true);
  });

  it('rejects an unknown field', () => {
    const parsed = patchContentRequestSchema.safeParse({ status: 'published' });
    expect(parsed.success).toBe(false);
  });
});

describe('contentDetailResponseSchema', () => {
  it('parses a fully-resolved detail response', () => {
    const parsed = contentDetailResponseSchema.safeParse(validContentDetail);
    expect(parsed.success).toBe(true);
  });

  it('requires translationFallback — it cannot be omitted', () => {
    const withoutFallback: Record<string, unknown> = { ...validContentDetail };
    delete withoutFallback.translationFallback;
    const parsed = contentDetailResponseSchema.safeParse(withoutFallback);
    expect(parsed.success).toBe(false);
  });

  it('reports a fallback locale distinct from the requested one', () => {
    const parsed = contentDetailResponseSchema.safeParse({
      ...validContentDetail,
      originalLocale: 'uz',
      locale: 'uz',
      translationFallback: true,
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.translationFallback).toBe(true);
  });

  it('accepts an optional hydrated cover with public variant urls', () => {
    const parsed = contentDetailResponseSchema.safeParse({
      ...validContentDetail,
      cover: {
        blurhash: 'LKO2?U%2Tw=w]~RBVZRi};RPxuwH',
        variants: [
          {
            label: 'md',
            format: 'webp',
            url: 'https://cdn.example/objects/variants/x/md.webp',
          },
        ],
      },
    });
    expect(parsed.success).toBe(true);
    expect(contentPublicCoverSchema.safeParse(parsed.data?.cover).success).toBe(true);
  });

  it('requires gallery — it cannot be omitted', () => {
    const withoutGallery: Record<string, unknown> = { ...validContentDetail };
    delete withoutGallery.gallery;
    const parsed = contentDetailResponseSchema.safeParse(withoutGallery);
    expect(parsed.success).toBe(false);
  });

  it('accepts a hydrated gallery with per-locale captions', () => {
    const parsed = contentDetailResponseSchema.safeParse({
      ...validContentDetail,
      gallery: [
        {
          mediaId: '01927e1a-0000-7000-8000-000000000099',
          sortOrder: 0,
          blurhash: 'LKO2?U%2Tw=w]~RBVZRi};RPxuwH',
          variants: [
            {
              label: 'md',
              format: 'webp',
              url: 'https://cdn.example/objects/variants/y/md.webp',
            },
          ],
          caption: { uz: 'Birinchi rasm' },
        },
      ],
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.gallery).toHaveLength(1);
  });
});

describe('contentListItemSchema and contentListQuerySchema', () => {
  it('parses a list item carrying the same locale-resolution fields', () => {
    const parsed = contentListItemSchema.safeParse({
      id: validContentDetail.id,
      type: 'post',
      categoryId: validContentDetail.categoryId,
      authorId: validContentDetail.authorId,
      coverMediaId: null,
      accessLevel: 'public',
      originalLocale: 'uz',
      locale: 'uz',
      translationFallback: false,
      title: 'Salom, dunyo',
      slug: 'salom-dunyo',
      summary: null,
      readingTimeMinutes: null,
      viewCount: 12,
      publishedAt: null,
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts every documented query filter', () => {
    const parsed = contentListQuerySchema.safeParse({
      type: 'photo_gallery',
      categoryId: validContentDetail.categoryId,
      tag: 'law',
      authorId: validContentDetail.authorId,
      q: 'kitob',
      locale: 'ru',
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts no filters at all', () => {
    const parsed = contentListQuerySchema.safeParse({});
    expect(parsed.success).toBe(true);
  });

  it('wraps list items with the shared cursor pagination meta', () => {
    const parsed = contentListResponseSchema.safeParse({
      data: [],
      meta: { hasMore: false },
    });
    expect(parsed.success).toBe(true);
  });
});

describe('contentMineQuerySchema and contentMineResponseSchema', () => {
  it('accepts limit and cursor query params', () => {
    const parsed = contentMineQuerySchema.safeParse({ limit: '20', cursor: 'eyJvIjoxMH0' });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.limit).toBe(20);
  });

  it('accepts an empty mine query', () => {
    const parsed = contentMineQuerySchema.safeParse({});
    expect(parsed.success).toBe(true);
  });

  it('wraps authoring items with cursor pagination meta', () => {
    const parsed = contentMineResponseSchema.safeParse({
      data: [],
      meta: { hasMore: false },
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.meta.nextCursor).toBeUndefined();
  });

  it('parses a mine page item using contentAuthoringItemSchema', () => {
    const parsed = contentAuthoringItemSchema.safeParse({
      id: '01927e1a-0000-7000-8000-000000000001',
      type: 'post',
      status: 'draft',
      categoryId: '01927e1a-0000-7000-8000-000000000002',
      authorId: '01927e1a-0000-7000-8000-000000000003',
      coverMediaId: null,
      videoProvider: null,
      videoUrl: null,
      videoId: null,
      videoDurationSeconds: null,
      accessLevel: 'public',
      originalLocale: 'uz',
      readingTimeMinutes: null,
      viewCount: 0,
      publishedAt: null,
      createdAt: '2026-08-04T10:00:00Z',
      updatedAt: '2026-08-04T10:00:00Z',
      translations: [],
    });
    expect(parsed.success).toBe(true);
  });
});

describe('contentAuthoringDetailResponseSchema', () => {
  it('parses authoring detail with bodyJson on translations', () => {
    const parsed = contentAuthoringDetailResponseSchema.safeParse({
      id: '01927e1a-0000-7000-8000-000000000001',
      type: 'post',
      status: 'draft',
      categoryId: '01927e1a-0000-7000-8000-000000000002',
      authorId: '01927e1a-0000-7000-8000-000000000003',
      coverMediaId: null,
      videoProvider: null,
      videoUrl: null,
      videoId: null,
      videoDurationSeconds: null,
      accessLevel: 'public',
      originalLocale: 'uz',
      readingTimeMinutes: 1,
      viewCount: 0,
      publishedAt: null,
      createdAt: '2026-08-04T10:00:00Z',
      updatedAt: '2026-08-04T10:00:00Z',
      translations: [
        {
          locale: 'uz',
          title: 'Title',
          slug: 'title',
          summary: null,
          bodyJson: { type: 'doc', content: [] },
        },
      ],
      latestReview: null,
    });
    expect(parsed.success).toBe(true);
  });

  it('parses authoring detail with a non-null latestReview', () => {
    const parsed = contentAuthoringDetailResponseSchema.safeParse({
      id: '01927e1a-0000-7000-8000-000000000001',
      type: 'post',
      status: 'rejected',
      categoryId: '01927e1a-0000-7000-8000-000000000002',
      authorId: '01927e1a-0000-7000-8000-000000000003',
      coverMediaId: null,
      videoProvider: null,
      videoUrl: null,
      videoId: null,
      videoDurationSeconds: null,
      accessLevel: 'public',
      originalLocale: 'uz',
      readingTimeMinutes: 1,
      viewCount: 0,
      publishedAt: null,
      createdAt: '2026-08-04T10:00:00Z',
      updatedAt: '2026-08-04T10:00:00Z',
      translations: [],
      latestReview: {
        decision: 'rejected',
        reason: 'Needs a primary source',
        createdAt: '2026-08-04T10:05:00Z',
      },
    });
    expect(parsed.success).toBe(true);
  });
});

describe('contentDiffResponseSchema', () => {
  const diffItem = {
    id: '01927e1a-0000-7000-8000-000000000001',
    type: 'post',
    status: 'published',
    categoryId: '01927e1a-0000-7000-8000-000000000002',
    authorId: '01927e1a-0000-7000-8000-000000000003',
    coverMediaId: null,
    videoProvider: null,
    videoUrl: null,
    videoId: null,
    videoDurationSeconds: null,
    accessLevel: 'public',
    originalLocale: 'uz',
    readingTimeMinutes: 1,
    viewCount: 0,
    publishedAt: '2026-08-04T10:00:00Z',
    createdAt: '2026-08-04T10:00:00Z',
    updatedAt: '2026-08-04T10:00:00Z',
    translations: [
      {
        locale: 'uz',
        title: 'Live title',
        slug: 'live-title',
        summary: null,
        bodyJson: { type: 'doc', content: [] },
        bodyHtml: '<p>Live</p>',
      },
    ],
  };

  it('parses live and pending as the same shape, including bodyHtml per translation', () => {
    const parsed = contentDiffResponseSchema.safeParse({
      live: diffItem,
      pending: {
        ...diffItem,
        translations: [
          {
            ...diffItem.translations[0],
            title: 'Pending title',
            bodyHtml: '<p>Pending</p>',
          },
        ],
      },
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.pending.translations[0]?.bodyHtml).toBe('<p>Pending</p>');
  });

  it('rejects a payload missing bodyHtml on a translation — not the plain authoring shape', () => {
    const withoutBodyHtml = {
      ...diffItem.translations[0],
    } as Record<string, unknown>;
    delete withoutBodyHtml.bodyHtml;
    const parsed = contentDiffResponseSchema.safeParse({
      live: { ...diffItem, translations: [withoutBodyHtml] },
      pending: diffItem,
    });
    expect(parsed.success).toBe(false);
  });

  it('strips latestReview if present — not part of the diff shape', () => {
    const parsed = contentDiffResponseSchema.safeParse({
      live: {
        ...diffItem,
        latestReview: { decision: 'rejected', reason: 'x', createdAt: '2026-08-04T10:05:00Z' },
      },
      pending: diffItem,
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.live).not.toHaveProperty('latestReview');
  });
});
