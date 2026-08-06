import type { ContentDetailResponse } from '@knowhub/contracts';
import { describe, expect, it } from 'vitest';

import {
  buildContentDetailPageSeo,
  buildContentHreflangAlternates,
  buildContentPublicUrl,
} from './build-content-page-seo';

const sampleDetail: ContentDetailResponse = {
  id: '0192b2e0-0000-7000-8000-000000000001',
  type: 'post',
  status: 'published',
  categoryId: '0192b2e0-0000-7000-8000-000000000002',
  authorId: '0192b2e0-0000-7000-8000-000000000003',
  coverMediaId: '0192b2e0-0000-7000-8000-000000000099',
  videoProvider: null,
  videoUrl: null,
  videoId: null,
  videoDurationSeconds: null,
  accessLevel: 'public',
  originalLocale: 'uz',
  locale: 'ru',
  translationFallback: false,
  title: 'Sample post title',
  slug: 'sample-post',
  summary: '  Short summary.  ',
  bodyHtml: '<p>Body</p>',
  readingTimeMinutes: 2,
  viewCount: 10,
  publishedAt: '2026-08-01T10:00:00.000Z',
};

describe('buildContentPublicUrl', () => {
  it('builds locale query URLs under /content/:slug', () => {
    expect(buildContentPublicUrl('https://knowhub.example', 'my-slug', 'en')).toBe(
      'https://knowhub.example/content/my-slug?lang=en',
    );
  });
});

describe('buildContentHreflangAlternates', () => {
  it('emits uz, ru, en and x-default alternates', () => {
    const alternates = buildContentHreflangAlternates('https://knowhub.example', 'sample-post');
    expect(alternates).toEqual([
      {
        hreflang: 'uz',
        href: 'https://knowhub.example/content/sample-post?lang=uz',
      },
      {
        hreflang: 'ru',
        href: 'https://knowhub.example/content/sample-post?lang=ru',
      },
      {
        hreflang: 'en',
        href: 'https://knowhub.example/content/sample-post?lang=en',
      },
      {
        hreflang: 'x-default',
        href: 'https://knowhub.example/content/sample-post?lang=uz',
      },
    ]);
  });
});

describe('buildContentDetailPageSeo', () => {
  it('maps title, trimmed summary, og fields and canonical for active locale', () => {
    const seo = buildContentDetailPageSeo(sampleDetail, 'https://knowhub.example', 'ru');

    expect(seo.documentTitle).toBe('Sample post title');
    expect(seo.description).toBe('Short summary.');
    expect(seo.canonicalUrl).toBe('https://knowhub.example/content/sample-post?lang=ru');
    expect(seo.og).toEqual({
      title: 'Sample post title',
      description: 'Short summary.',
      type: 'article',
      url: 'https://knowhub.example/content/sample-post?lang=ru',
      imageUrl: null,
    });
    expect(seo.hreflangAlternates).toHaveLength(4);
  });

  it('omits description when summary is empty', () => {
    const seo = buildContentDetailPageSeo(
      { ...sampleDetail, summary: null },
      'https://knowhub.example',
      'uz',
    );
    expect(seo.description).toBeNull();
    expect(seo.og.description).toBeNull();
  });
});
