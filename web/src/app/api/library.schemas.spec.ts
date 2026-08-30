import { describe, expect, it } from 'vitest';

import { parseLibraryListResponse, parseLibraryMineResponse } from './library.schemas';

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

describe('parseLibraryMineResponse', () => {
  it('parses a mine page with status and a non-null latestReview', () => {
    const raw = {
      data: [
        {
          id: '01927e1a-0000-7000-8000-000000000030',
          itemType: 'law',
          categoryId: '01927e1a-0000-7000-8000-000000000010',
          submittedBy: '01927e1a-0000-7000-8000-000000000011',
          url: 'https://lex.uz/example',
          sourceName: null,
          authorName: null,
          publishedYear: null,
          contentLocale: null,
          locale: 'uz',
          translationFallback: false,
          title: 'Example law',
          description: 'Description',
          lastCheckedAt: null,
          isReachable: null,
          createdAt: '2026-08-01T10:00:00.000Z',
          updatedAt: '2026-08-01T10:00:00.000Z',
          status: 'rejected',
          latestReview: {
            decision: 'rejected',
            reason: 'Broken link',
            createdAt: '2026-08-02T10:00:00.000Z',
          },
        },
      ],
      meta: { hasMore: false },
    };
    const result = parseLibraryMineResponse(raw);
    expect(result.data).toHaveLength(1);
    expect(result.data[0]?.latestReview).toEqual({
      decision: 'rejected',
      reason: 'Broken link',
      createdAt: '2026-08-02T10:00:00.000Z',
    });
  });
});
