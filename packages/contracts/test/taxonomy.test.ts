import { describe, expect, it } from 'vitest';

import {
  adminCategoriesResponseSchema,
  adminCategoryRowSchema,
  adminTagRowSchema,
  adminTagsResponseSchema,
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

describe('adminCategoryRowSchema and adminCategoriesResponseSchema', () => {
  const validAdminRow = {
    id: '01927e1a-0000-7000-8000-000000000010',
    parentId: null,
    slug: 'law',
    depth: 0,
    sortOrder: 0,
    icon: 'scale',
    isActive: false,
    translations: {
      uz: { name: 'Huquq', description: null },
      ru: { name: 'Право', description: 'Юридические материалы' },
    },
  };

  it('parses a flat admin row carrying a partial per-locale translation map', () => {
    const parsed = adminCategoryRowSchema.safeParse(validAdminRow);
    expect(parsed.success).toBe(true);
  });

  it('accepts a row with no translations at all (freshly created, still inactive)', () => {
    const parsed = adminCategoryRowSchema.safeParse({ ...validAdminRow, translations: {} });
    expect(parsed.success).toBe(true);
  });

  it('has no children field — unlike categoryTreeNodeSchema this is flat, not nested', () => {
    const parsed = adminCategoryRowSchema.safeParse({ ...validAdminRow, children: [] });
    // `children` is an unknown extra key on a non-strict object — Zod ignores it rather
    // than rejecting, so this only proves the schema itself never requires or shapes it.
    expect(parsed.success).toBe(true);
    expect(parsed.success && (parsed.data as { children?: unknown }).children).toBeUndefined();
  });

  it('rejects a description that is missing (not even null) for a present locale', () => {
    const parsed = adminCategoryRowSchema.safeParse({
      ...validAdminRow,
      translations: { uz: { name: 'Huquq' } },
    });
    expect(parsed.success).toBe(false);
  });

  it('parses the standard { data, meta } collection envelope, never-paginated', () => {
    const parsed = adminCategoriesResponseSchema.safeParse({
      data: [validAdminRow],
      meta: { hasMore: false },
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a bare array — every collection uses the same envelope', () => {
    const parsed = adminCategoriesResponseSchema.safeParse([validAdminRow]);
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

describe('adminTagRowSchema and adminTagsResponseSchema', () => {
  const validAdminTagRow = {
    id: '01927e1a-0000-7000-8000-000000000020',
    slug: 'labour-law',
    usageCount: 42,
    translations: {
      uz: { name: 'Mehnat huquqi' },
      en: { name: 'Labour law' },
    },
  };

  it('parses a flat admin row carrying a partial per-locale translation map (no description field)', () => {
    const parsed = adminTagRowSchema.safeParse(validAdminTagRow);
    expect(parsed.success).toBe(true);
  });

  it('accepts a row with no translations at all', () => {
    const parsed = adminTagRowSchema.safeParse({ ...validAdminTagRow, translations: {} });
    expect(parsed.success).toBe(true);
  });

  it('strips a description key on a translation entry — tags have no such column to carry it', () => {
    const parsed = adminTagRowSchema.safeParse({
      ...validAdminTagRow,
      translations: { en: { name: 'Labour law', description: 'not a tag field' } },
    });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.translations.en).toEqual({ name: 'Labour law' });
  });

  it('parses the standard { data, meta } collection envelope, never-paginated', () => {
    const parsed = adminTagsResponseSchema.safeParse({
      data: [validAdminTagRow],
      meta: { hasMore: false },
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a bare array — every collection uses the same envelope', () => {
    const parsed = adminTagsResponseSchema.safeParse([validAdminTagRow]);
    expect(parsed.success).toBe(false);
  });
});
