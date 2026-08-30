import { z } from 'zod';

import { contentLatestReviewSchema, contentStatusSchema } from './content.js';
import { cursorPaginationMetaSchema } from './cursor-pagination.js';
import { localeCodeSchema } from './locale.js';

/**
 * Curated library link shapes (docs/05-API.md § Library, docs/04-DATA-MODEL.md § 5 —
 * Library).
 *
 * `LIBRARY_ITEM_TYPES` mirrors `libraryItemTypeEnum` in
 * `backend/src/db/schema/enums.ts` — a value list, not an import, because contracts
 * never depends on backend code.
 */

export const LIBRARY_ITEM_TYPES = [
  'book',
  'article',
  'law',
  'norm',
  'post',
  'video',
  'course',
  'other',
] as const;
export const libraryItemTypeSchema = z.enum(LIBRARY_ITEM_TYPES);
export type LibraryItemType = z.infer<typeof libraryItemTypeSchema>;

/**
 * `title`/`description` are `NOT NULL` per locale on `library_item_translations` — unlike
 * category translations, `description` is required here, never optional.
 */
export const libraryItemTranslationInputSchema = z.object({
  title: z.string().min(1),
  description: z.string().min(1),
});
export type LibraryItemTranslationInput = z.infer<typeof libraryItemTranslationInputSchema>;

export const libraryItemTranslationsInputSchema = z.partialRecord(
  localeCodeSchema,
  libraryItemTranslationInputSchema,
);
export type LibraryItemTranslationsInput = z.infer<typeof libraryItemTranslationsInputSchema>;

/** `GET /library` list row — same locale-resolution contract as content list rows. */
export const libraryListItemSchema = z.object({
  id: z.uuid(),
  itemType: libraryItemTypeSchema,
  categoryId: z.uuid(),
  url: z.url(),
  sourceName: z.string().nullable(),
  authorName: z.string().nullable(),
  publishedYear: z.number().int().nullable(),
  contentLocale: localeCodeSchema.nullable(),
  locale: localeCodeSchema,
  translationFallback: z.boolean(),
  title: z.string(),
  description: z.string(),
  createdAt: z.iso.datetime(),
});
export type LibraryListItem = z.infer<typeof libraryListItemSchema>;

/** `GET /library` query filters (docs/05-API.md § Library). */
export const libraryListQuerySchema = z.object({
  itemType: libraryItemTypeSchema.optional(),
  categoryId: z.uuid().optional(),
  contentLocale: localeCodeSchema.optional(),
  q: z.string().optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().optional(),
});
export type LibraryListQuery = z.infer<typeof libraryListQuerySchema>;

export const libraryListResponseSchema = z.object({
  data: z.array(libraryListItemSchema),
  meta: cursorPaginationMetaSchema,
});
export type LibraryListResponse = z.infer<typeof libraryListResponseSchema>;

/** `GET /library/{id}` — adds ownership, moderation status and link-check fields. */
export const libraryDetailResponseSchema = z.object({
  id: z.uuid(),
  itemType: libraryItemTypeSchema,
  categoryId: z.uuid(),
  submittedBy: z.uuid(),
  url: z.url(),
  sourceName: z.string().nullable(),
  authorName: z.string().nullable(),
  publishedYear: z.number().int().nullable(),
  contentLocale: localeCodeSchema.nullable(),
  locale: localeCodeSchema,
  translationFallback: z.boolean(),
  title: z.string(),
  description: z.string(),
  lastCheckedAt: z.iso.datetime().nullable(),
  isReachable: z.boolean().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type LibraryDetailResponse = z.infer<typeof libraryDetailResponseSchema>;

/**
 * `POST /library` — teacher submission; enters `in_review` server-side (never
 * client-supplied). `409 DUPLICATE_LIBRARY_URL` on a normalised-URL collision.
 */
export const createLibraryItemRequestSchema = z.strictObject({
  itemType: libraryItemTypeSchema,
  categoryId: z.uuid(),
  url: z.url(),
  sourceName: z.string().min(1).optional(),
  authorName: z.string().min(1).optional(),
  publishedYear: z.number().int().optional(),
  contentLocale: localeCodeSchema.optional(),
  translations: libraryItemTranslationsInputSchema,
});
export type CreateLibraryItemRequest = z.infer<typeof createLibraryItemRequestSchema>;

/**
 * `PATCH /library/{id}` — teachers may edit their submission fields; `status` is
 * moderator-only (enforced server-side). A moderator setting `status` to `published` or
 * `rejected` on an `in_review` item routes through the moderation decide flow internally
 * (owner ruling, 2026-08-29 — docs/05-API.md § Library) — same `moderation_reviews` row,
 * notification and audit entry as `POST /moderation/library_item/{id}/approve|reject`.
 * `reason` is moderator-only input, same as `status`: it mirrors
 * `moderationRejectRequestSchema`'s `reason` and is required in that case for `rejected`
 * (`rejection_needs_reason`'s `length(trim(reason)) >= 10`); it is ignored for every
 * other patch, moderator or not.
 */
export const patchLibraryItemRequestSchema = z.strictObject({
  itemType: libraryItemTypeSchema.optional(),
  categoryId: z.uuid().optional(),
  url: z.url().optional(),
  sourceName: z.string().min(1).nullable().optional(),
  authorName: z.string().min(1).nullable().optional(),
  publishedYear: z.number().int().nullable().optional(),
  contentLocale: localeCodeSchema.nullable().optional(),
  translations: libraryItemTranslationsInputSchema.optional(),
  status: contentStatusSchema.optional(),
  reason: z.string().trim().min(10).optional(),
});
export type PatchLibraryItemRequest = z.infer<typeof patchLibraryItemRequestSchema>;

/**
 * `GET /library/mine` row — the authenticated teacher's own submission, any status
 * (docs/05-API.md § Library, owner ruling 2026-08-30, P7-T16b). Composed from
 * `libraryDetailResponseSchema` (no redeclaration) plus the two fields a public read may
 * never carry: `status`, and `latestReview` reusing `contentLatestReviewSchema` unchanged
 * — the same shape `GET /content/mine/{id}` and `PUT /tests/{id}/questions` already
 * return. `latestReview` is `null` before the item's first moderation decision.
 */
export const libraryMineItemSchema = libraryDetailResponseSchema.extend({
  status: contentStatusSchema,
  latestReview: contentLatestReviewSchema.nullable(),
});
export type LibraryMineItem = z.infer<typeof libraryMineItemSchema>;

/** `GET /library/mine` query — cursor pagination plus the same optional `?locale=` override `GET /library` and `GET /library/{id}` accept. */
export const libraryMineQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().optional(),
  locale: localeCodeSchema.optional(),
});
export type LibraryMineQuery = z.infer<typeof libraryMineQuerySchema>;

export const libraryMineResponseSchema = z.object({
  data: z.array(libraryMineItemSchema),
  meta: cursorPaginationMetaSchema,
});
export type LibraryMineResponse = z.infer<typeof libraryMineResponseSchema>;
