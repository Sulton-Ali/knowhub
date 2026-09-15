import type { SearchContentResult } from '@knowhub/contracts';

import { toContentListItem } from './to-content-list-item';

function resultFixture(overrides: Partial<SearchContentResult> = {}): SearchContentResult {
  return {
    kind: 'content',
    id: '0192b2e0-0000-0000-0000-000000000001',
    type: 'post',
    title: 'Salom, dunyo!',
    summary: 'A short summary.',
    slug: 'salom-dunyo',
    locale: 'uz',
    ...overrides,
  };
}

describe('toContentListItem', () => {
  it('carries over every field a search hit actually has', () => {
    const item = toContentListItem(resultFixture());

    expect(item.id).toBe('0192b2e0-0000-0000-0000-000000000001');
    expect(item.type).toBe('post');
    expect(item.title).toBe('Salom, dunyo!');
    expect(item.summary).toBe('A short summary.');
    expect(item.slug).toBe('salom-dunyo');
    expect(item.locale).toBe('uz');
  });

  it('fills the fields ContentCard never reads with harmless placeholders, not fabricated data', () => {
    const item = toContentListItem(resultFixture({ summary: null, locale: 'ru' }));

    expect(item.publishedAt).toBeNull();
    expect(item.cover).toBeUndefined();
    expect(item.viewCount).toBe(0);
    expect(item.readingTimeMinutes).toBeNull();
    expect(item.summary).toBeNull();
  });
});
