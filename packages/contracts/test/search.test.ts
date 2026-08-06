import { describe, expect, it } from 'vitest';

import {
  searchContentResultSchema,
  searchLibraryResultSchema,
  searchQuerySchema,
  searchResponseSchema,
  searchResultSchema,
} from '../src/index.js';

describe('searchQuerySchema', () => {
  it('accepts every documented filter plus cursor and limit', () => {
    const parsed = searchQuerySchema.safeParse({
      q: 'kitob',
      type: 'library',
      categoryId: '01927e1a-0000-7000-8000-000000000040',
      tag: 'labour-law',
      limit: 20,
      cursor: 'eyJvIjo0MH0',
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts an omitted type — search spans both kinds by default', () => {
    const parsed = searchQuerySchema.safeParse({ q: 'kitob' });
    expect(parsed.success).toBe(true);
  });

  it('rejects a type outside content|library — it filters by entity kind, not content type', () => {
    const parsed = searchQuerySchema.safeParse({ q: 'kitob', type: 'law' });
    expect(parsed.success).toBe(false);
  });

  it('rejects an empty q — search always needs a query', () => {
    const parsed = searchQuerySchema.safeParse({ q: '' });
    expect(parsed.success).toBe(false);
  });
});

describe('searchResultSchema (content ∪ library, discriminated on kind)', () => {
  it('parses a content result with a highlight', () => {
    const parsed = searchResultSchema.safeParse({
      kind: 'content',
      id: '01927e1a-0000-7000-8000-000000000041',
      type: 'post',
      title: 'Mehnat huquqi',
      summary: 'Qisqacha mazmun',
      slug: 'mehnat-huquqi',
      locale: 'uz',
      highlight: '…<em>kitob</em>…',
    });
    expect(parsed.success).toBe(true);
    expect(searchContentResultSchema.safeParse(parsed.data).success).toBe(true);
  });

  it('parses a library result without highlight — absent in degraded responses', () => {
    const parsed = searchResultSchema.safeParse({
      kind: 'library',
      id: '01927e1a-0000-7000-8000-000000000042',
      itemType: 'law',
      title: 'Mehnat kodeksi',
      url: 'https://lex.uz/some-law',
    });
    expect(parsed.success).toBe(true);
    expect(searchLibraryResultSchema.safeParse(parsed.data).success).toBe(true);
  });

  it('rejects an undocumented kind', () => {
    const parsed = searchResultSchema.safeParse({
      kind: 'test',
      id: '01927e1a-0000-7000-8000-000000000043',
      title: 'Some test',
    });
    expect(parsed.success).toBe(false);
  });
});

describe('searchResponseSchema', () => {
  it('parses a non-degraded response with totalHits and hasMore', () => {
    const parsed = searchResponseSchema.safeParse({
      data: [
        {
          kind: 'library',
          id: '01927e1a-0000-7000-8000-000000000042',
          itemType: 'law',
          title: 'Mehnat kodeksi',
          url: 'https://lex.uz/some-law',
        },
      ],
      meta: { nextCursor: 'eyJvIjo0MH0', hasMore: true, totalHits: 137, degraded: false },
    });
    expect(parsed.success).toBe(true);
  });

  it('parses a degraded response — meta.degraded is what clients must handle', () => {
    const parsed = searchResponseSchema.safeParse({
      data: [],
      meta: { hasMore: false, totalHits: 0, degraded: true },
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.meta.degraded).toBe(true);
  });

  it('rejects a response missing totalHits', () => {
    const parsed = searchResponseSchema.safeParse({
      data: [],
      meta: { hasMore: false, degraded: false },
    });
    expect(parsed.success).toBe(false);
  });
});
