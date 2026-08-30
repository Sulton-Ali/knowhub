import type { ContentDetailResponse } from '@knowhub/contracts';
import { describe, expect, it } from 'vitest';

import {
  buildContentDetailPageSeo,
  buildContentHreflangAlternates,
  buildContentPublicUrl,
  pickContentCoverOgImageUrl,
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
  gallery: [],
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

  it('sets og.imageUrl to null when cover is absent', () => {
    const seo = buildContentDetailPageSeo(sampleDetail, 'https://knowhub.example', 'uz');
    expect(seo.og.imageUrl).toBeNull();
  });

  it('sets og.imageUrl from public cover variants when present', () => {
    const seo = buildContentDetailPageSeo(
      {
        ...sampleDetail,
        cover: {
          blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
          variants: [
            { label: 'sm', format: 'jpeg', url: 'https://cdn.example/cover-sm.jpeg' },
            { label: 'md', format: 'webp', url: 'https://cdn.example/cover-md.webp' },
            { label: 'lg', format: 'avif', url: 'https://cdn.example/cover-lg.avif' },
            { label: 'lg', format: 'jpeg', url: 'https://cdn.example/cover-lg.jpeg' },
          ],
        },
      },
      'https://knowhub.example',
      'uz',
    );
    expect(seo.og.imageUrl).toBe('https://cdn.example/cover-lg.jpeg');
  });
});

describe('pickContentCoverOgImageUrl', () => {
  it('returns null for missing cover or empty variants', () => {
    expect(pickContentCoverOgImageUrl(undefined)).toBeNull();
    expect(pickContentCoverOgImageUrl({ blurhash: null, variants: [] })).toBeNull();
  });

  it('prefers lg over md and sm, then jpeg over webp and avif within a label', () => {
    const url = pickContentCoverOgImageUrl({
      blurhash: null,
      variants: [
        { label: 'sm', format: 'jpeg', url: 'https://cdn.example/sm.jpeg' },
        { label: 'md', format: 'jpeg', url: 'https://cdn.example/md.jpeg' },
        { label: 'lg', format: 'avif', url: 'https://cdn.example/lg.avif' },
        { label: 'lg', format: 'webp', url: 'https://cdn.example/lg.webp' },
      ],
    });
    expect(url).toBe('https://cdn.example/lg.webp');
  });

  it('falls back to smaller labels when larger has no matching format', () => {
    const url = pickContentCoverOgImageUrl({
      blurhash: null,
      variants: [{ label: 'md', format: 'jpeg', url: 'https://cdn.example/md.jpeg' }],
    });
    expect(url).toBe('https://cdn.example/md.jpeg');
  });
});
