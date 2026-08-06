import { describe, expect, it } from 'vitest';

import { parseLibraryListResponse } from './library.schemas';

describe('parseLibraryListResponse', () => {
  it('parses a library list page', () => {
    const raw = {
      data: [
        {
          id: '01927e1a-0000-7000-8000-000000000030',
          itemType: 'law',
          categoryId: '01927e1a-0000-7000-8000-000000000010',
          url: 'https://lex.uz/example',
          sourceName: null,
          authorName: null,
          publishedYear: null,
          contentLocale: null,
          locale: 'uz',
          translationFallback: false,
          title: 'Example law',
          description: 'Description',
          createdAt: '2026-08-01T10:00:00.000Z',
        },
      ],
      meta: { hasMore: false },
    };
    const result = parseLibraryListResponse(raw);
    expect(result.data).toHaveLength(1);
  });
});
