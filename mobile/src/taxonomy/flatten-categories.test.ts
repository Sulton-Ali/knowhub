import type { CategoryTreeNode } from '@knowhub/contracts';

import { flattenActiveCategories } from './flatten-categories';

function nodeFixture(overrides: Partial<CategoryTreeNode> = {}): CategoryTreeNode {
  return {
    id: '1',
    slug: 'law',
    depth: 0,
    sortOrder: 0,
    icon: null,
    isActive: true,
    name: 'Law',
    description: null,
    children: [],
    ...overrides,
  };
}

describe('flattenActiveCategories', () => {
  it('flattens nested children into one list, in depth-first order', () => {
    const tree = [
      nodeFixture({
        id: '1',
        name: 'Law',
        children: [nodeFixture({ id: '1a', name: 'Civil law', depth: 1, children: [] })],
      }),
      nodeFixture({ id: '2', name: 'Books', children: [] }),
    ];

    const flat = flattenActiveCategories(tree);

    expect(flat.map((node) => node.id)).toEqual(['1', '1a', '2']);
  });

  it('drops inactive categories at any depth', () => {
    const tree = [
      nodeFixture({
        id: '1',
        isActive: false,
        children: [nodeFixture({ id: '1a', depth: 1, children: [] })],
      }),
    ];

    const flat = flattenActiveCategories(tree);

    expect(flat.map((node) => node.id)).toEqual(['1a']);
  });
});
