import { z } from 'zod';

import { cursorPaginationMetaSchema } from './cursor-pagination.js';
import { localeCodeSchema } from './locale.js';

/**
 * Category and tag shapes (docs/05-API.md § Content — public reads: `/categories`,
 * `/tags`; § Moderation (admin panel): `/admin/categories`, `/admin/tags`;
 * docs/04-DATA-MODEL.md § 2 — Taxonomy).
 *
 * Public reads carry the resolved name/description for the requested locale — never a
 * translation map. Admin writes carry a per-locale translation map instead, because one
 * request can set more than one locale at once. A category needs a translation in all
 * three locales before it can be *activated* — that cross-field rule is enforced in the
 * service layer (docs/04-DATA-MODEL.md § 2), not at this contract layer.
 */

export const categoryTranslationInputSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1).optional(),
});
export type CategoryTranslationInput = z.infer<typeof categoryTranslationInputSchema>;

export const categoryTranslationsInputSchema = z.partialRecord(
  localeCodeSchema,
  categoryTranslationInputSchema,
);
export type CategoryTranslationsInput = z.infer<typeof categoryTranslationsInputSchema>;

const categoryTreeNodeFields = {
  id: z.uuid(),
  slug: z.string(),
  depth: z.number().int().min(0).max(2),
  sortOrder: z.number().int(),
  icon: z.string().nullable(),
  isActive: z.boolean(),
  name: z.string(),
  description: z.string().nullable(),
};

export interface CategoryTreeNode {
  id: string;
  slug: string;
  depth: number;
  sortOrder: number;
  icon: string | null;
  isActive: boolean;
  name: string;
  description: string | null;
  children: CategoryTreeNode[];
}

/**
 * `GET /categories` node — "full tree" means nested `children`, resolved in the
 * requested locale (docs/05-API.md § Content — public reads).
 */
export const categoryTreeNodeSchema: z.ZodType<CategoryTreeNode> = z.object({
  ...categoryTreeNodeFields,
  children: z.lazy(() => z.array(categoryTreeNodeSchema)),
});

/**
 * `GET /categories` — the standard collection envelope (docs/05-API.md § Success —
 * collections), even though the tree never actually paginates: `data` holds the
 * top-level nodes (each nesting its own `children`), and `meta.hasMore` is always
 * `false`. One response shape for every collection, so clients never special-case.
 */
export const categoriesResponseSchema = z.object({
  data: z.array(categoryTreeNodeSchema),
  meta: cursorPaginationMetaSchema,
});
export type CategoriesResponse = z.infer<typeof categoriesResponseSchema>;

export const createCategoryRequestSchema = z.strictObject({
  parentId: z.uuid().nullable().optional(),
  slug: z.string().min(1),
  sortOrder: z.number().int().optional(),
  icon: z.string().min(1).nullable().optional(),
  isActive: z.boolean().optional(),
  translations: categoryTranslationsInputSchema,
});
export type CreateCategoryRequest = z.infer<typeof createCategoryRequestSchema>;

export const patchCategoryRequestSchema = z.strictObject({
  parentId: z.uuid().nullable().optional(),
  slug: z.string().min(1).optional(),
  sortOrder: z.number().int().optional(),
  icon: z.string().min(1).nullable().optional(),
  isActive: z.boolean().optional(),
  translations: categoryTranslationsInputSchema.optional(),
});
export type PatchCategoryRequest = z.infer<typeof patchCategoryRequestSchema>;

/**
 * `GET /admin/categories` row translation (Phase 7 T12 — owner ruling 2026-08-30, mirrors
 * the `GET /admin/badges` precedent, `badges.ts`). This is a READ shape, so `description`
 * keeps `category_translations.description`'s own nullability (`04-DATA-MODEL.md` § 2)
 * rather than `categoryTranslationInputSchema`'s write-side optional-but-non-null string.
 */
export const adminCategoryTranslationSchema = z.object({
  name: z.string(),
  description: z.string().nullable(),
});
export type AdminCategoryTranslation = z.infer<typeof adminCategoryTranslationSchema>;

/** A locale with no translation row is simply absent — same `partialRecord` shape the
 * write-side `categoryTranslationsInputSchema` already uses. */
export const adminCategoryTranslationsSchema = z.partialRecord(
  localeCodeSchema,
  adminCategoryTranslationSchema,
);
export type AdminCategoryTranslations = z.infer<typeof adminCategoryTranslationsSchema>;

/**
 * `GET /admin/categories` row. Flat, not nested — unlike `categoryTreeNodeSchema`'s
 * `children` array, this carries `parentId` and lets the admin UI build its own tree
 * client-side from the full flat set (it already has `depth`/`sortOrder` to do so),
 * rather than repeating a per-locale translation map at every nesting level of a second
 * recursive shape. Carries ALL THREE locales' translations per row (`adminCategoryTranslationsSchema`)
 * — unlike the public `categoryTreeNodeSchema`'s single locale-resolved `name`/
 * `description` — because the admin edit form (`PATCH … { translations }`) edits every
 * locale at once.
 */
export const adminCategoryRowSchema = z.object({
  id: z.uuid(),
  parentId: z.uuid().nullable(),
  slug: z.string(),
  depth: z.number().int().min(0).max(2),
  sortOrder: z.number().int(),
  icon: z.string().nullable(),
  isActive: z.boolean(),
  translations: adminCategoryTranslationsSchema,
});
export type AdminCategoryRow = z.infer<typeof adminCategoryRowSchema>;

/**
 * `GET /admin/categories` response (docs/05-API.md § Moderation (admin panel), owner
 * ruling 2026-08-30). **No pagination** — `categories.depth`'s `max_depth <= 2` CHECK
 * (`04-DATA-MODEL.md` § 2) caps the table at three levels, a small bounded set unlike
 * `users`/`audit_log`/`badges`, which is why this reuses the module's OWN existing
 * precedent instead: `categoriesResponseSchema`/`tagsResponseSchema` above already carry
 * the standard `{ data, meta }` envelope with `meta.hasMore` always `false` rather than
 * `GET /admin/badges`/`GET /admin/users`'s cursor pagination. **Includes inactive
 * categories** — same reasoning as `GET /admin/badges`, a moderator managing the
 * catalogue needs to see (and reactivate) a category it has deactivated just as much as
 * an active one. Ordered by `sortOrder` then `slug`, matching `TaxonomyRepository
 * .listAllCategories`'s existing order (already used by the write paths' own
 * depth/descendant walks).
 */
export const adminCategoriesResponseSchema = z.object({
  data: z.array(adminCategoryRowSchema),
  meta: cursorPaginationMetaSchema,
});
export type AdminCategoriesResponse = z.infer<typeof adminCategoriesResponseSchema>;

export const tagTranslationInputSchema = z.object({
  name: z.string().min(1),
});
export type TagTranslationInput = z.infer<typeof tagTranslationInputSchema>;

export const tagTranslationsInputSchema = z.partialRecord(
  localeCodeSchema,
  tagTranslationInputSchema,
);
export type TagTranslationsInput = z.infer<typeof tagTranslationsInputSchema>;

/** `GET /tags` row — resolved name in the requested locale. */
export const tagSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  usageCount: z.number().int().nonnegative(),
  name: z.string(),
});
export type Tag = z.infer<typeof tagSchema>;

/**
 * `GET /tags` — ordered by `usage_count`, most-used first. Same standard collection
 * envelope as every other list (docs/05-API.md § Success — collections); it never
 * actually paginates, so `meta.hasMore` is always `false`.
 */
export const tagsResponseSchema = z.object({
  data: z.array(tagSchema),
  meta: cursorPaginationMetaSchema,
});
export type TagsResponse = z.infer<typeof tagsResponseSchema>;

export const createTagRequestSchema = z.strictObject({
  slug: z.string().min(1),
  translations: tagTranslationsInputSchema,
});
export type CreateTagRequest = z.infer<typeof createTagRequestSchema>;

export const patchTagRequestSchema = z.strictObject({
  slug: z.string().min(1).optional(),
  translations: tagTranslationsInputSchema.optional(),
});
export type PatchTagRequest = z.infer<typeof patchTagRequestSchema>;
