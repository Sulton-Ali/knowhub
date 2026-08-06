import { convertToParamMap } from '@angular/router';
import { describe, expect, it } from 'vitest';

import {
  flattenActiveCategories,
  isSearchQueryReady,
  searchQueryFromParamMap,
} from './search-query';

describe('searchQueryFromParamMap', () => {
  it('maps documented search query params', () => {
    const params = convertToParamMap({
      q: ' kitob ',
      type: 'library',
      categoryId: '01927e1a-0000-7000-8000-000000000040',
      tag: 'labour-law',
      cursor: 'abc',
    });
    expect(searchQueryFromParamMap(params)).toEqual({
      q: 'kitob',
      type: 'library',
      categoryId: '01927e1a-0000-7000-8000-000000000040',
      tag: 'labour-law',
      cursor: 'abc',
    });
  });

  it('is not ready until q is non-empty', () => {
    expect(isSearchQueryReady({ q: '' })).toBe(false);
    expect(isSearchQueryReady({ q: 'a' })).toBe(true);
  });
});

describe('flattenActiveCategories', () => {
  it('skips inactive nodes but keeps active descendants', () => {
    const flat = flattenActiveCategories([
      {
        id: '1',
        slug: 'a',
        depth: 0,
        sortOrder: 0,
        icon: null,
        isActive: false,
        name: 'Hidden',
        description: null,
        children: [
          {
            id: '2',
            slug: 'b',
            depth: 1,
            sortOrder: 0,
            icon: null,
            isActive: true,
            name: 'Visible',
            description: null,
            children: [],
          },
        ],
      },
    ]);
    expect(flat.map((n) => n.id)).toEqual(['2']);
  });
});
