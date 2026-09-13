import { describe, expect, it } from 'vitest';

import { moderationDetailItemSchema } from '../src/index.js';

const contentId = '01927e1a-0000-7000-8000-000000000001';
const categoryId = '01927e1a-0000-7000-8000-000000000002';
const authorId = '01927e1a-0000-7000-8000-000000000003';
const author = { id: authorId, displayName: 'Aziza Karimova' };

const contentItem = {
  id: contentId,
  type: 'post' as const,
  status: 'in_review' as const,
  categoryId,
  authorId,
  coverMediaId: null,
  videoProvider: null,
  videoUrl: null,
  videoId: null,
  videoDurationSeconds: null,
  accessLevel: 'public' as const,
  originalLocale: 'uz' as const,
  readingTimeMinutes: 1,
  viewCount: 0,
  publishedAt: null,
  createdAt: '2026-08-04T10:00:00Z',
  updatedAt: '2026-08-04T10:00:00Z',
  translations: [
    {
      locale: 'uz' as const,
      title: 'Title',
      slug: 'title',
      summary: null,
      bodyJson: { type: 'doc', content: [] },
    },
  ],
  latestReview: null,
  gallery: [],
};

const testId = '01927e1a-0000-7000-8000-000000000005';
const questionId = '01927e1a-0000-7000-8000-000000000006';

const testItem = {
  id: testId,
  authorId,
  categoryId,
  status: 'in_review' as const,
  originalLocale: 'uz' as const,
  timeLimitSeconds: 1800,
  questionCount: 20,
  passScorePercent: 70,
  maxAttempts: null,
  shuffleQuestions: true,
  shuffleOptions: true,
  revealAnswers: 'after_submit' as const,
  pointsReward: 10,
  grantsCertificate: false,
  certificateTemplateId: null,
  availableFrom: null,
  availableTo: null,
  accessLevel: 'registered' as const,
  publishedAt: null,
  createdAt: '2026-08-04T10:00:00Z',
  updatedAt: '2026-08-04T10:00:00Z',
  translations: [
    { locale: 'uz' as const, title: 'Test', slug: 'test', description: null, instructions: null },
  ],
  pool: [{ questionId, sortOrder: 0, pointsOverride: null }],
  latestReview: null,
};

const libraryItemId = '01927e1a-0000-7000-8000-000000000030';

const libraryItem = {
  id: libraryItemId,
  itemType: 'law' as const,
  categoryId,
  submittedBy: authorId,
  status: 'in_review' as const,
  url: 'https://lex.uz/some-law',
  sourceName: 'lex.uz',
  authorName: null,
  publishedYear: 2019,
  contentLocale: 'uz' as const,
  locale: 'uz' as const,
  translationFallback: false,
  title: 'Mehnat kodeksi',
  description: 'Mehnat munosabatlarini tartibga soluvchi qonun',
  lastCheckedAt: null,
  isReachable: null,
  createdAt: '2026-08-04T10:00:00Z',
  updatedAt: '2026-08-04T10:00:00Z',
};

const pathId = '01927e1a-0000-7000-8000-000000000070';

const pathItem = {
  id: pathId,
  categoryId,
  authorId,
  status: 'draft' as const,
  coverMediaId: null,
  accessLevel: 'public' as const,
  locale: 'uz' as const,
  translationFallback: false,
  title: 'Kirish',
  slug: 'kirish',
  description: null,
  publishedAt: null,
  createdAt: '2026-08-04T10:00:00Z',
  items: [],
};

describe('moderationDetailItemSchema', () => {
  it('parses a content variant — any status, not just published/in_review', () => {
    const parsed = moderationDetailItemSchema.safeParse({
      targetType: 'content',
      item: { ...contentItem, status: 'draft' },
      author,
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a content variant with no author summary — additive, not optional', () => {
    const parsed = moderationDetailItemSchema.safeParse({
      targetType: 'content',
      item: contentItem,
    });
    expect(parsed.success).toBe(false);
  });

  it('parses a test variant carrying only the bare pool — no options/keys/explanation fields', () => {
    const parsed = moderationDetailItemSchema.safeParse({
      targetType: 'test',
      item: testItem,
      author,
    });
    expect(parsed.success).toBe(true);
    const item = parsed.data?.targetType === 'test' ? parsed.data.item : undefined;
    expect(item).not.toBeUndefined();
    expect(JSON.stringify(item)).not.toMatch(/isCorrect|shortAnswerKey|explanation/i);
  });

  it('parses a test variant with a non-null latestReview', () => {
    const parsed = moderationDetailItemSchema.safeParse({
      targetType: 'test',
      item: {
        ...testItem,
        status: 'rejected',
        latestReview: {
          decision: 'rejected',
          reason: 'Pool needs a harder question',
          createdAt: '2026-08-04T10:05:00Z',
        },
      },
      author,
    });
    expect(parsed.success).toBe(true);
    const item = parsed.data?.targetType === 'test' ? parsed.data.item : undefined;
    expect(item?.latestReview).toEqual({
      decision: 'rejected',
      reason: 'Pool needs a harder question',
      createdAt: '2026-08-04T10:05:00Z',
    });
  });

  it('strips an isCorrect field smuggled onto a pool entry — never part of this shape', () => {
    const parsed = moderationDetailItemSchema.safeParse({
      targetType: 'test',
      item: { ...testItem, pool: [{ ...testItem.pool[0], isCorrect: true }] },
      author,
    });
    expect(parsed.success).toBe(true);
    const item = parsed.data?.targetType === 'test' ? parsed.data.item : undefined;
    expect(item?.pool[0]).not.toHaveProperty('isCorrect');
  });

  it('parses a library_item variant, carrying status — moderation-only, not on the public shape', () => {
    const parsed = moderationDetailItemSchema.safeParse({
      targetType: 'library_item',
      item: libraryItem,
      author,
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.targetType === 'library_item' ? parsed.data.item.status : undefined).toBe(
      'in_review',
    );
  });

  it('rejects a library_item variant missing status (owner ruling, 2026-08-30)', () => {
    const withoutStatus = { ...libraryItem } as Record<string, unknown>;
    delete withoutStatus.status;
    const parsed = moderationDetailItemSchema.safeParse({
      targetType: 'library_item',
      item: withoutStatus,
      author,
    });
    expect(parsed.success).toBe(false);
  });

  it('parses a path variant, carrying status — moderation-only, not on the public shape', () => {
    const parsed = moderationDetailItemSchema.safeParse({
      targetType: 'path',
      item: pathItem,
      author,
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.targetType === 'path' ? parsed.data.item.status : undefined).toBe('draft');
  });

  it('rejects a path variant missing status (owner ruling, 2026-08-30)', () => {
    const withoutStatus = { ...pathItem } as Record<string, unknown>;
    delete withoutStatus.status;
    const parsed = moderationDetailItemSchema.safeParse({
      targetType: 'path',
      item: withoutStatus,
      author,
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects a path variant with no author summary — additive, not optional', () => {
    const parsed = moderationDetailItemSchema.safeParse({ targetType: 'path', item: pathItem });
    expect(parsed.success).toBe(false);
  });

  it('rejects a targetType outside the four unified tables', () => {
    const parsed = moderationDetailItemSchema.safeParse({
      targetType: 'teacher_application',
      item: contentItem,
      author,
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects a content targetType paired with a test item — the union is discriminated', () => {
    const parsed = moderationDetailItemSchema.safeParse({
      targetType: 'content',
      item: testItem,
      author,
    });
    expect(parsed.success).toBe(false);
  });
});
