import { describe, expect, it } from 'vitest';

import { parseCategoriesResponse, parseTagsResponse } from './taxonomy.schemas';

describe('parseCategoriesResponse', () => {
  it('parses a nested category tree', () => {
    const raw = {
      data: [
        {
          id: '01927e1a-0000-7000-8000-000000000010',
          slug: 'law',
          depth: 0,
          sortOrder: 0,
          icon: null,
          isActive: true,
          name: 'Law',
          description: null,
          children: [
            {
              id: '01927e1a-0000-7000-8000-000000000011',
              slug: 'labour',
              depth: 1,
              sortOrder: 0,
              icon: null,
              isActive: true,
              name: 'Labour',
              description: null,
              children: [],
            },
          ],
        },
      ],
      meta: { hasMore: false },
    };
    const result = parseCategoriesResponse(raw);
    expect(result.data[0]?.children).toHaveLength(1);
  });
});

describe('parseTagsResponse', () => {
  it('parses tags ordered by usage', () => {
    const raw = {
      data: [
        {
          id: '01927e1a-0000-7000-8000-000000000020',
          slug: 'labour-law',
          usageCount: 3,
          name: 'Labour law',
        },
      ],
      meta: { hasMore: false },
    };
    const result = parseTagsResponse(raw);
    expect(result.data[0]?.slug).toBe('labour-law');
  });
});
