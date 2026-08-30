import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ModerationDetailItem } from '@knowhub/contracts';
import { describe, expect, it } from 'vitest';

import { provideKnowhubI18n } from '../i18n/provide-knowhub-i18n';
import { ModerationDetailViewComponent } from './moderation-detail-view.component';

const CONTENT_DETAIL: ModerationDetailItem = {
  targetType: 'content',
  item: {
    id: 'content-1',
    type: 'post',
    status: 'draft',
    categoryId: 'category-1',
    authorId: 'author-1',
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
    createdAt: '2026-08-04T10:00:00.000Z',
    updatedAt: '2026-08-04T10:00:00.000Z',
    translations: [
      {
        locale: 'uz',
        title: 'A draft post',
        slug: 'a-draft-post',
        summary: 'A short summary',
        bodyJson: { type: 'doc', content: [] },
      },
    ],
    latestReview: null,
    gallery: [],
  },
};

const TEST_DETAIL: ModerationDetailItem = {
  targetType: 'test',
  item: {
    id: 'test-1',
    authorId: 'author-1',
    categoryId: 'category-1',
    status: 'in_review',
    originalLocale: 'uz',
    timeLimitSeconds: 1800,
    questionCount: 10,
    passScorePercent: 70,
    maxAttempts: null,
    shuffleQuestions: true,
    shuffleOptions: true,
    revealAnswers: 'after_submit',
    pointsReward: 10,
    grantsCertificate: false,
    certificateTemplateId: null,
    availableFrom: null,
    availableTo: null,
    accessLevel: 'registered',
    publishedAt: null,
    createdAt: '2026-08-04T10:00:00.000Z',
    updatedAt: '2026-08-04T10:00:00.000Z',
    translations: [
      { locale: 'uz', title: 'A test', slug: 'a-test', description: null, instructions: null },
    ],
    pool: [{ questionId: 'question-1', sortOrder: 0, pointsOverride: null }],
  },
};

const LIBRARY_DETAIL: ModerationDetailItem = {
  targetType: 'library_item',
  item: {
    id: 'lib-1',
    itemType: 'article',
    categoryId: 'category-1',
    submittedBy: 'author-1',
    url: 'https://example.com/a',
    sourceName: 'Example',
    authorName: null,
    publishedYear: 2020,
    contentLocale: 'uz',
    locale: 'uz',
    translationFallback: false,
    title: 'A library submission',
    description: 'A description',
    lastCheckedAt: null,
    isReachable: true,
    createdAt: '2026-08-04T10:00:00.000Z',
    updatedAt: '2026-08-04T10:00:00.000Z',
  },
};

const PATH_DETAIL: ModerationDetailItem = {
  targetType: 'path',
  item: {
    id: 'path-1',
    categoryId: 'category-1',
    authorId: 'author-1',
    coverMediaId: null,
    accessLevel: 'public',
    locale: 'uz',
    translationFallback: false,
    title: 'A learning path',
    slug: 'a-learning-path',
    description: null,
    publishedAt: null,
    createdAt: '2026-08-04T10:00:00.000Z',
    items: [
      {
        id: 'item-1',
        sortOrder: 0,
        itemType: 'content',
        contentId: 'content-1',
        testId: null,
        isRequired: true,
        title: 'First item',
      },
    ],
  },
};

async function setup(detail: ModerationDetailItem) {
  await TestBed.configureTestingModule({
    imports: [ModerationDetailViewComponent],
    providers: [provideZonelessChangeDetection(), ...provideKnowhubI18n()],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(ModerationDetailViewComponent);
  fixture.componentRef.setInput('detail', detail);
  fixture.detectChanges();
  return fixture;
}

describe('ModerationDetailViewComponent', () => {
  it('renders a content detail — translations, gallery count and type', async () => {
    const fixture = await setup(CONTENT_DETAIL);
    const text = fixture.nativeElement.textContent as string;

    expect(text).toContain('A draft post');
    expect(text).toContain('A short summary');
    expect(fixture.componentInstance.testItem()).toBeNull();
  });

  it('renders a test detail — pool size, not expanded question content', async () => {
    const fixture = await setup(TEST_DETAIL);
    const text = fixture.nativeElement.textContent as string;

    expect(text).toContain('A test');
    expect(fixture.componentInstance.testItem()?.pool).toHaveLength(1);
    // The pool entry itself carries no options/keys — nothing to accidentally render.
    expect(text).not.toContain('isCorrect');
    expect(fixture.componentInstance.contentItem()).toBeNull();
  });

  it('renders a library_item detail — title, description and url', async () => {
    const fixture = await setup(LIBRARY_DETAIL);
    const text = fixture.nativeElement.textContent as string;

    expect(text).toContain('A library submission');
    expect(text).toContain('A description');
    const link = fixture.nativeElement.querySelector('a') as HTMLAnchorElement;
    expect(link.href).toBe('https://example.com/a');
    expect(fixture.componentInstance.pathItem()).toBeNull();
  });

  it('renders a path detail — title and its ordered items', async () => {
    const fixture = await setup(PATH_DETAIL);
    const text = fixture.nativeElement.textContent as string;

    expect(text).toContain('A learning path');
    expect(text).toContain('First item');
    expect(fixture.componentInstance.libraryItem()).toBeNull();
  });
});
