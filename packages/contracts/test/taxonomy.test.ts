import { describe, expect, it } from 'vitest';

import {
  categoriesResponseSchema,
  categoryTreeNodeSchema,
  createCategoryRequestSchema,
  createTagRequestSchema,
  patchCategoryRequestSchema,
  patchTagRequestSchema,
  tagSchema,
  tagsResponseSchema,
} from '../src/index.js';

const validCategoryNode = {
  id: '01927e1a-0000-7000-8000-000000000010',
  slug: 'law',
  depth: 0,
  sortOrder: 0,
  icon: 'scale',
  isActive: true,
  name: 'Law',
  description: null,
  children: [],
};

describe('categoryTreeNodeSchema', () => {
  it('parses a leaf node with no children', () => {
    const parsed = categoryTreeNodeSchema.safeParse(validCategoryNode);
    expect(parsed.success).toBe(true);
  });

  it('parses nested children recursively', () => {
    const parsed = categoryTreeNodeSchema.safeParse({
      ...validCategoryNode,
      children: [
        {
          ...validCategoryNode,
          id: '01927e1a-0000-7000-8000-000000000011',
          slug: 'civil-law',
          depth: 1,
          children: [],
        },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a depth beyond the 3-level max (0,1,2)', () => {
    const parsed = categoryTreeNodeSchema.safeParse({ ...validCategoryNode, depth: 3 });
    expect(parsed.success).toBe(false);
  });
});

describe('categoriesResponseSchema', () => {
  it('parses the standard { data, meta } collection envelope, never-paginated', () => {
    const parsed = categoriesResponseSchema.safeParse({
      data: [validCategoryNode],
      meta: { hasMore: false },
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a bare array — every collection uses the same envelope', () => {
    const parsed = categoriesResponseSchema.safeParse([validCategoryNode]);
    expect(parsed.success).toBe(false);
  });
});

describe('createCategoryRequestSchema', () => {
  it('accepts a create request with a partial per-locale translation map', () => {
    const parsed = createCategoryRequestSchema.safeParse({
      slug: 'law',
      translations: {
        uz: { name: 'Huquq' },
        ru: { name: 'Право', description: 'Юридические материалы' },
      },
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects an unknown field', () => {
    const parsed = createCategoryRequestSchema.safeParse({
      slug: 'law',
      translations: { uz: { name: 'Huquq' } },
      color: 'blue',
    });
    expect(parsed.success).toBe(false);
  });
});

describe('patchCategoryRequestSchema', () => {
  it('accepts a partial update touching only isActive', () => {
    const parsed = patchCategoryRequestSchema.safeParse({ isActive: false });
    expect(parsed.success).toBe(true);
  });

  it('rejects a translation entry missing name', () => {
    const parsed = patchCategoryRequestSchema.safeParse({
      translations: { uz: { description: 'no name here' } },
    });
    expect(parsed.success).toBe(false);
  });
});

describe('tagSchema and tagsResponseSchema', () => {
  it('parses a tag row resolved in the requested locale', () => {
    const parsed = tagSchema.safeParse({
      id: '01927e1a-0000-7000-8000-000000000020',
      slug: 'labour-law',
      usageCount: 42,
      name: 'Labour law',
    });
    expect(parsed.success).toBe(true);
  });

  it('parses GET /tags in the standard collection envelope, ordered by usageCount', () => {
    const parsed = tagsResponseSchema.safeParse({
      data: [
        {
          id: '01927e1a-0000-7000-8000-000000000020',
          slug: 'labour-law',
          usageCount: 42,
          name: 'Labour law',
        },
        { id: '01927e1a-0000-7000-8000-000000000021', slug: 'tax', usageCount: 10, name: 'Tax' },
      ],
      meta: { hasMore: false },
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a bare array — every collection uses the same envelope', () => {
    const parsed = tagsResponseSchema.safeParse([
      {
        id: '01927e1a-0000-7000-8000-000000000020',
        slug: 'labour-law',
        usageCount: 42,
        name: 'Labour law',
      },
    ]);
    expect(parsed.success).toBe(false);
  });
});

describe('createTagRequestSchema and patchTagRequestSchema', () => {
  it('accepts a create request with a per-locale name map', () => {
    const parsed = createTagRequestSchema.safeParse({
      slug: 'tax',
      translations: { uz: { name: 'Soliq' }, en: { name: 'Tax' } },
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a create request missing translations', () => {
    const parsed = createTagRequestSchema.safeParse({ slug: 'tax' });
    expect(parsed.success).toBe(false);
  });

  it('accepts a patch touching only the slug', () => {
    const parsed = patchTagRequestSchema.safeParse({ slug: 'tax-law' });
    expect(parsed.success).toBe(true);
  });
});
