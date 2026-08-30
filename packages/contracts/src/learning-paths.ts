import { z } from 'zod';

import { accessLevelSchema, contentLatestReviewSchema, contentStatusSchema } from './content.js';
import { cursorPaginationMetaSchema } from './cursor-pagination.js';
import { localeCodeSchema } from './locale.js';

/**
 * Learning path shapes (docs/05-API.md § Learning paths; docs/04-DATA-MODEL.md § 9 —
 * `learning_paths`, `learning_path_translations`, `learning_path_items`,
 * `learning_path_completions`).
 *
 * `learning_paths` has no `updated_at` column (unlike `content_items`/`tests`) — omitted
 * from every shape below on purpose, not forgotten.
 */

export const PATH_ITEM_TYPES = ['content', 'test'] as const;
export const pathItemTypeSchema = z.enum(PATH_ITEM_TYPES);
export type PathItemType = z.infer<typeof pathItemTypeSchema>;

// ——— Translations ———

/**
 * `learning_path_translations` — `title` `NOT NULL`, `description` nullable, `slug`
 * `NOT NULL` and `UNIQUE (locale, slug)`. `slug` optional on create the same way
 * `upsertTranslationRequestSchema` (`content.ts`) treats it — omitted means server-side
 * slugify-from-title, not a client-supplied value. `409 SLUG_TAKEN` on collision.
 */
export const pathTranslationInputSchema = z.strictObject({
  locale: localeCodeSchema,
  title: z.string().min(1),
  slug: z.string().min(1).optional(),
  description: z.string().min(1).optional(),
});
export type PathTranslationInput = z.infer<typeof pathTranslationInputSchema>;

export const patchPathTranslationSchema = z.strictObject({
  locale: localeCodeSchema,
  title: z.string().min(1).optional(),
  slug: z.string().min(1).optional(),
  description: z.string().nullable().optional(),
});
export type PatchPathTranslation = z.infer<typeof patchPathTranslationSchema>;

export const pathAuthoringTranslationSchema = z.object({
  locale: localeCodeSchema,
  title: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
});
export type PathAuthoringTranslation = z.infer<typeof pathAuthoringTranslationSchema>;

// ——— Items ———

/**
 * One `learning_path_items` row, hydrated with the underlying content/test's title for
 * display — flagged: the title hydration itself (source locale, fallback rule) is this
 * task's minimal reading, not pinned by the doc, which names only the item fields on
 * `learning_path_items` (`04-DATA-MODEL.md` § 9). `exactly_one_target` (the DB CHECK) is
 * restated structurally by the discriminated union on `PUT /paths/{id}/items`'s request
 * below, not by this read shape, which is a flat row like `testPoolEntrySchema`
 * (`assessment.ts`).
 */
export const pathItemSchema = z.object({
  id: z.uuid(),
  sortOrder: z.number().int().nonnegative(),
  itemType: pathItemTypeSchema,
  contentId: z.uuid().nullable(),
  testId: z.uuid().nullable(),
  isRequired: z.boolean(),
  title: z.string(),
});
export type PathItem = z.infer<typeof pathItemSchema>;

/**
 * `PUT /paths/{id}/items` — replaces the entire item list. `sortOrder` follows array
 * index, never client-supplied (same precedent as `replaceTestPoolRequestSchema`,
 * `assessment.ts`) — `learning_path_items` carries a plain IMMEDIATE `UNIQUE (path_id,
 * sort_order)` (no `DEFERRABLE`, owner ruling 2026-08-29; `04-DATA-MODEL.md` § 9), so the
 * server does a full delete-then-reinsert to commit a reorder rather than the API
 * inventing temporary sort values, not so a client can pick its own order numbers.
 */
export const putPathItemsRequestSchema = z.strictObject({
  items: z.array(
    z.discriminatedUnion('itemType', [
      z.strictObject({
        itemType: z.literal('content'),
        contentId: z.uuid(),
        isRequired: z.boolean().default(true),
      }),
      z.strictObject({
        itemType: z.literal('test'),
        testId: z.uuid(),
        isRequired: z.boolean().default(true),
      }),
    ]),
  ),
});
export type PutPathItemsRequest = z.infer<typeof putPathItemsRequestSchema>;

export const pathItemsResponseSchema = z.object({
  items: z.array(pathItemSchema),
});
export type PathItemsResponse = z.infer<typeof pathItemsResponseSchema>;

// ——— POST /paths · PATCH /paths/{id} (teacher + owner) ———

export const createPathRequestSchema = z.strictObject({
  categoryId: z.uuid(),
  accessLevel: accessLevelSchema.default('public'),
  coverMediaId: z.uuid().optional(),
  translations: z.array(pathTranslationInputSchema).min(1),
});
export type CreatePathRequest = z.infer<typeof createPathRequestSchema>;

/**
 * `status` is teacher-writable to submit (`draft` → `in_review`) and moderator-writable
 * for the decision outcome, both through this one PATCH — same reuse `library.ts`'s
 * `patchLibraryItemRequestSchema` documents ("status is moderator-only, enforced
 * server-side"), not a separate submit endpoint the way `tests` has one.
 */
export const patchPathRequestSchema = z.strictObject({
  categoryId: z.uuid().optional(),
  coverMediaId: z.uuid().nullable().optional(),
  accessLevel: accessLevelSchema.optional(),
  status: contentStatusSchema.optional(),
  translations: z.array(patchPathTranslationSchema).optional(),
});
export type PatchPathRequest = z.infer<typeof patchPathRequestSchema>;

const pathAuthoringCoreFields = {
  id: z.uuid(),
  authorId: z.string(),
  categoryId: z.uuid(),
  status: contentStatusSchema,
  coverMediaId: z.uuid().nullable(),
  accessLevel: accessLevelSchema,
  publishedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
};

/** Response for `POST /paths` and `PATCH /paths/{id}` — full per-locale translations. */
export const pathAuthoringItemSchema = z.object({
  ...pathAuthoringCoreFields,
  translations: z.array(pathAuthoringTranslationSchema),
});
export type PathAuthoringItem = z.infer<typeof pathAuthoringItemSchema>;

// ——— GET /paths/mine (teacher + owner) ———

/**
 * `GET /paths/mine` row (docs/05-API.md § Learning paths, owner ruling 2026-08-30,
 * P7-T21b). Composed from `pathAuthoringItemSchema` — no redeclaration — plus the two
 * fields no public read may carry: `latestReview` (`contentLatestReviewSchema`, same
 * shape `GET /library/mine`'s field of the same name already returns) and `items`
 * (`pathItemSchema`, same shape `GET /paths/{slug}`'s own `items` field already returns)
 * so the builder can rehydrate a path's contents from this one row without a second call.
 * `translations` — inherited from `pathAuthoringItemSchema` unchanged — carries every
 * locale, not one resolved locale, the same "editor edits per-locale directly" posture
 * `GET /content/mine` uses (see the doc's own paragraph for why this differs from
 * `GET /library/mine`, which resolves one locale per row instead).
 */
export const pathMineItemSchema = pathAuthoringItemSchema.extend({
  latestReview: contentLatestReviewSchema.nullable(),
  items: z.array(pathItemSchema),
});
export type PathMineItem = z.infer<typeof pathMineItemSchema>;

/** `GET /paths/mine` query — cursor pagination only, no `?locale=` (see `pathMineItemSchema`'s doc comment for why). */
export const pathMineQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().optional(),
});
export type PathMineQuery = z.infer<typeof pathMineQuerySchema>;

export const pathMineResponseSchema = z.object({
  data: z.array(pathMineItemSchema),
  meta: cursorPaginationMetaSchema,
});
export type PathMineResponse = z.infer<typeof pathMineResponseSchema>;

// ——— GET /paths · GET /paths/{slug} (public) ———

const pathPublicCoreFields = {
  id: z.uuid(),
  categoryId: z.uuid(),
  authorId: z.string(),
  coverMediaId: z.uuid().nullable(),
  accessLevel: accessLevelSchema,
  locale: localeCodeSchema,
  translationFallback: z.boolean(),
  title: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  publishedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
};

/**
 * `GET /paths` list row. `itemsCount` is flagged — a plain `COUNT(*)` on
 * `learning_path_items` for the row, useful for a path card ("6 items") but not a field
 * the doc names.
 */
export const pathListItemSchema = z.object({
  ...pathPublicCoreFields,
  itemsCount: z.number().int().nonnegative(),
});
export type PathListItem = z.infer<typeof pathListItemSchema>;

export const pathListQuerySchema = z.object({
  categoryId: z.uuid().optional(),
  authorId: z.uuid().optional(),
  q: z.string().optional(),
  locale: localeCodeSchema.optional(),
  limit: z.coerce.number().int().optional(),
  cursor: z.string().optional(),
});
export type PathListQuery = z.infer<typeof pathListQuerySchema>;

export const pathsResponseSchema = z.object({
  data: z.array(pathListItemSchema),
  meta: cursorPaginationMetaSchema,
});
export type PathsResponse = z.infer<typeof pathsResponseSchema>;

/** `GET /paths/{slug}` — adds the ordered item list. */
export const pathDetailResponseSchema = z.object({
  ...pathPublicCoreFields,
  items: z.array(pathItemSchema),
});
export type PathDetailResponse = z.infer<typeof pathDetailResponseSchema>;

// ——— GET /paths/{id}/progress (auth, computed) ———

/**
 * `GET /paths/{id}/progress` — computed at request time, never stored
 * (`04-DATA-MODEL.md` § 9: "Path progress is computed … never stored as a column";
 * `AGENTS.md` hard rule 7).
 *
 * `percent` is `null`, never `0`, when `requiredItems` is `0` (an empty path, or one
 * whose items are all optional) — same "rate is null, not zero, on a zero denominator"
 * rule `testAnalyticsResponseSchema.passRatePercent` (`assessment.ts`) already pins for
 * an identical division-by-zero case; `0` would read as "nothing done" on a path where
 * there is structurally nothing REQUIRED to do, which is a different, false claim.
 */
export const pathProgressItemSchema = z.object({
  pathItemId: z.uuid(),
  isRequired: z.boolean(),
  completedAt: z.iso.datetime().nullable(),
});
export type PathProgressItem = z.infer<typeof pathProgressItemSchema>;

export const pathProgressResponseSchema = z.object({
  pathId: z.uuid(),
  totalItems: z.number().int().nonnegative(),
  requiredItems: z.number().int().nonnegative(),
  completedItems: z.number().int().nonnegative(),
  completedRequiredItems: z.number().int().nonnegative(),
  percent: z.number().nullable(),
  items: z.array(pathProgressItemSchema),
});
export type PathProgressResponse = z.infer<typeof pathProgressResponseSchema>;

// ——— POST /paths/{id}/items/{itemId}/complete (auth, content items only) ———

/**
 * `learning_path_completions` has exactly two writers (`05-API.md`'s "Completions" note,
 * owner ruling 2026-08-30, P7-T9b): a `test` item completes automatically the moment the
 * student's attempt grades into a PASS (`AttemptsPostGradingService`, no client-facing
 * shape of its own); a `content` item completes through this endpoint instead, since
 * there is no server-observable "the student finished reading/watching this" event to
 * hang an automatic write on. Empty body — `z.strictObject({})` matches
 * `moderationApproveRequestSchema`'s identical shape for the same reason (a POST that
 * needs no body still gets its body validated, so an accidental payload is rejected
 * rather than silently ignored).
 */
export const completePathItemRequestSchema = z.strictObject({});
export type CompletePathItemRequest = z.infer<typeof completePathItemRequestSchema>;

/**
 * The `learning_path_completions` row for the just-completed (or already-completed —
 * this endpoint is idempotent) item. `completedAt` is the FIRST completion's timestamp on
 * a replay, never refreshed to "now" — same "re-derive the same stable value" posture
 * `POST /badges/{id}/award`'s response documents for its own idempotent replay.
 */
export const pathItemCompletionSchema = z.object({
  pathItemId: z.uuid(),
  completedAt: z.iso.datetime(),
});
export type PathItemCompletion = z.infer<typeof pathItemCompletionSchema>;
