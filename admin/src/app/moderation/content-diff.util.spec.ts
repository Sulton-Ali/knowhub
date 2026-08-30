import type { ContentDiffPayload } from '@knowhub/contracts';
import { describe, expect, it } from 'vitest';

import { computeContentDiff } from './content-diff.util';

function basePayload(overrides: Partial<ContentDiffPayload> = {}): ContentDiffPayload {
  return {
    id: 'content-1',
    type: 'post',
    status: 'published',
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
        title: 'Live title',
        slug: 'live-title',
        summary: null,
        bodyJson: { type: 'doc', content: [] },
        bodyHtml: '<p>a</p>',
      },
    ],
    ...overrides,
  };
}

describe('computeContentDiff', () => {
  it('marks a changed scalar field and an unchanged one correctly', () => {
    const live = basePayload({ accessLevel: 'public', categoryId: 'category-1' });
    const pending = basePayload({ accessLevel: 'registered', categoryId: 'category-1' });

    const result = computeContentDiff(live, pending);

    const accessLevel = result.scalarFields.find((f) => f.field === 'accessLevel');
    expect(accessLevel).toMatchObject({
      liveValue: 'public',
      pendingValue: 'registered',
      changed: true,
    });

    const categoryId = result.scalarFields.find((f) => f.field === 'categoryId');
    expect(categoryId).toMatchObject({
      liveValue: 'category-1',
      pendingValue: 'category-1',
      changed: false,
    });
  });

  it('marks an identical translation as unchanged with no field-level flags set', () => {
    const translation: ContentDiffPayload['translations'][number] = {
      locale: 'uz',
      title: 'Same',
      slug: 'same',
      summary: null,
      bodyJson: { type: 'doc', content: [] },
      bodyHtml: '<p>x</p>',
    };
    const live = basePayload({ translations: [translation] });
    const pending = basePayload({ translations: [{ ...translation }] });

    const result = computeContentDiff(live, pending);

    expect(result.translations).toEqual([
      {
        locale: 'uz',
        status: 'unchanged',
        live: translation,
        pending: translation,
        titleChanged: false,
        slugChanged: false,
        summaryChanged: false,
        bodyHtmlChanged: false,
      },
    ]);
  });

  it('marks a translation with only a body change as "changed" with just bodyHtmlChanged set', () => {
    const live = basePayload({
      translations: [
        {
          locale: 'uz',
          title: 'Same title',
          slug: 'same',
          summary: null,
          bodyJson: { type: 'doc', content: [] },
          bodyHtml: '<p>old</p>',
        },
      ],
    });
    const pending = basePayload({
      translations: [
        {
          locale: 'uz',
          title: 'Same title',
          slug: 'same',
          summary: null,
          bodyJson: { type: 'doc', content: [] },
          bodyHtml: '<p>new</p>',
        },
      ],
    });

    const result = computeContentDiff(live, pending);

    expect(result.translations).toHaveLength(1);
    expect(result.translations[0]).toMatchObject({
      status: 'changed',
      titleChanged: false,
      slugChanged: false,
      summaryChanged: false,
      bodyHtmlChanged: true,
    });
  });

  it('marks a locale present only in pending as "added"', () => {
    const live = basePayload({ translations: [] });
    const pending = basePayload({
      translations: [
        {
          locale: 'en',
          title: 'New locale',
          slug: 'new-locale',
          summary: null,
          bodyJson: { type: 'doc', content: [] },
          bodyHtml: '<p>c</p>',
        },
      ],
    });

    const result = computeContentDiff(live, pending);

    expect(result.translations).toHaveLength(1);
    expect(result.translations[0]).toMatchObject({ locale: 'en', status: 'added', live: null });
  });

  it('marks a locale present only in live as "removed"', () => {
    const live = basePayload({
      translations: [
        {
          locale: 'ru',
          title: 'Old locale',
          slug: 'old-locale',
          summary: null,
          bodyJson: { type: 'doc', content: [] },
          bodyHtml: '<p>d</p>',
        },
      ],
    });
    const pending = basePayload({ translations: [] });

    const result = computeContentDiff(live, pending);

    expect(result.translations).toHaveLength(1);
    expect(result.translations[0]).toMatchObject({
      locale: 'ru',
      status: 'removed',
      pending: null,
    });
  });
});
