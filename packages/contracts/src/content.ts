import { z } from 'zod';

import { cursorPaginationMetaSchema } from './cursor-pagination.js';
import { localeCodeSchema } from './locale.js';
import { mediaVariantFormatSchema, mediaVariantLabelSchema } from './media.js';
import { moderationDecisionSchema } from './moderation.js';

/**
 * Content authoring and public-read shapes (docs/05-API.md § Content — public reads and
 * § Content — authoring; docs/04-DATA-MODEL.md § 4 — Content).
 *
 * `bodyJson` (ProseMirror) is the only rich-text input. It is deliberately typed as an
 * opaque JSON object here — node/mark allow-list validation is a separate concern
 * (ADR-005) owned by its own validator, not duplicated at the contract layer.
 */

export const CONTENT_TYPES = ['post', 'video', 'photo_gallery'] as const;
export const contentTypeSchema = z.enum(CONTENT_TYPES);
export type ContentType = z.infer<typeof contentTypeSchema>;

export const CONTENT_STATUSES = [
  'draft',
  'in_review',
  'published',
  'rejected',
  'archived',
] as const;
export const contentStatusSchema = z.enum(CONTENT_STATUSES);
export type ContentStatus = z.infer<typeof contentStatusSchema>;

export const VIDEO_PROVIDERS = ['youtube', 'vimeo', 'self_hosted'] as const;
export const videoProviderSchema = z.enum(VIDEO_PROVIDERS);
export type VideoProvider = z.infer<typeof videoProviderSchema>;

/**
 * The DB enum (`docs/04-DATA-MODEL.md` § 4) also has `paid`, but monetisation is
 * modelled, not implemented (§ 10 — Monetisation). `paid` is deliberately absent here —
 * not forgotten — until price/currency enforcement exists; owner decision 2026-08-05.
 * Do not add `price`/`currency` to this contract alongside it.
 */
export const ACCESS_LEVELS = ['public', 'registered'] as const;
export const accessLevelSchema = z.enum(ACCESS_LEVELS);
export type AccessLevel = z.infer<typeof accessLevelSchema>;

/** Opaque ProseMirror document. Structure is validated elsewhere against an allow-list. */
export const proseMirrorJsonSchema = z.record(z.string(), z.unknown());
export type ProseMirrorJson = z.infer<typeof proseMirrorJsonSchema>;

/**
 * `type: 'video'` requires `videoUrl` — it backs the `video_fields_present` CHECK on
 * `content_items` (docs/04-DATA-MODEL.md § 4). Modelled as a discriminated union so the
 * requirement is structural, not a refinement. `videoProvider`/`videoId` are never
 * client-supplied — they are derived server-side by parsing the URL (ADR-004).
 */
const createContentSharedFields = {
  categoryId: z.uuid(),
  originalLocale: localeCodeSchema,
  accessLevel: accessLevelSchema.default('public'),
};

export const createContentRequestSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('video'),
    videoUrl: z.url(),
    ...createContentSharedFields,
  }),
  z.strictObject({
    type: z.literal('post'),
    ...createContentSharedFields,
  }),
  z.strictObject({
    type: z.literal('photo_gallery'),
    ...createContentSharedFields,
  }),
]);
export type CreateContentRequest = z.infer<typeof createContentRequestSchema>;

export const patchContentRequestSchema = z.strictObject({
  categoryId: z.uuid().optional(),
  coverMediaId: z.uuid().optional(),
  videoUrl: z.url().optional(),
  accessLevel: accessLevelSchema.optional(),
});
export type PatchContentRequest = z.infer<typeof patchContentRequestSchema>;

/**
 * `PUT /content/{id}/translations/{locale}`. `bodyJson` is the only body input — a
 * request carrying `bodyHtml` is not a recognised field and fails validation (400),
 * per docs/05-API.md § Content — authoring and ADR-005.
 */
export const upsertTranslationRequestSchema = z.strictObject({
  title: z.string().min(1),
  slug: z.string().min(1).optional(),
  summary: z.string().min(1).optional(),
  bodyJson: proseMirrorJsonSchema,
});
export type UpsertTranslationRequest = z.infer<typeof upsertTranslationRequestSchema>;

/** Translation row on authoring reads — includes stored ProseMirror JSON. */
export const contentAuthoringTranslationSchema = z.object({
  locale: localeCodeSchema,
  title: z.string(),
  slug: z.string(),
  summary: z.string().nullable(),
  bodyJson: proseMirrorJsonSchema,
});

export type ContentAuthoringTranslation = z.infer<typeof contentAuthoringTranslationSchema>;

/** List/summary translation row (no body) — mine list and mutation responses. */
export const contentAuthoringTranslationSummarySchema = z.object({
  locale: localeCodeSchema,
  title: z.string(),
  slug: z.string(),
  summary: z.string().nullable(),
});

export type ContentAuthoringTranslationSummary = z.infer<
  typeof contentAuthoringTranslationSummarySchema
>;

const contentAuthoringItemFields = {
  id: z.uuid(),
  type: contentTypeSchema,
  status: contentStatusSchema,
  categoryId: z.uuid(),
  authorId: z.string(),
  coverMediaId: z.uuid().nullable(),
  videoProvider: videoProviderSchema.nullable(),
  videoUrl: z.url().nullable(),
  videoId: z.string().nullable(),
  videoDurationSeconds: z.number().int().nonnegative().nullable(),
  accessLevel: accessLevelSchema,
  originalLocale: localeCodeSchema,
  readingTimeMinutes: z.number().int().nonnegative().nullable(),
  viewCount: z.number().int().nonnegative(),
  publishedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};

/** Authoring item returned by create/mine/mutations — translations omit bodyJson. */
export const contentAuthoringItemSchema = z.object({
  ...contentAuthoringItemFields,
  translations: z.array(contentAuthoringTranslationSummarySchema),
});

export type ContentAuthoringItem = z.infer<typeof contentAuthoringItemSchema>;

/**
 * The latest `moderation_reviews` decision for this content item, so the author can read
 * why it was rejected without a separate moderation-queue lookup they have no access to
 * (owner ruling, 2026-08-29). `null` when the item has never been decided (still `draft`
 * with no submission, or awaiting its first decision).
 */
export const contentLatestReviewSchema = z.object({
  decision: moderationDecisionSchema,
  reason: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type ContentLatestReview = z.infer<typeof contentLatestReviewSchema>;

/**
 * `GET /content/mine/{id}` for teacher + owner — full translations including `bodyJson` for
 * editor hydration (docs/05-API.md § Content — authoring).
 */
export const contentAuthoringDetailResponseSchema = z.object({
  ...contentAuthoringItemFields,
  translations: z.array(contentAuthoringTranslationSchema),
  latestReview: contentLatestReviewSchema.nullable(),
});

export type ContentAuthoringDetailResponse = z.infer<typeof contentAuthoringDetailResponseSchema>;

/**
 * `GET /moderation/content/{id}/diff` — `{ live, pending }` (docs/05-API.md §
 * Moderation (admin panel), owner ruling 2026-08-30). Composed from
 * `contentAuthoringDetailResponseSchema` rather than redeclared: same item fields, minus
 * `latestReview` (irrelevant to a field-level diff, and `pending` has none of its own —
 * it is an undecided snapshot), plus `bodyHtml` per translation. `bodyHtml` is the value
 * already rendered and stored — for `live` at `content_translations.body_html`, for
 * `pending` at the `content_revisions.snapshot` written when the edit was staged — never
 * re-rendered on this read (ADR-005). Placed here, not in `moderation.ts`, to avoid a
 * circular import: `content.ts` already imports `moderationDecisionSchema` from
 * `./moderation.js`, so `moderation.ts` importing back from `./content.js` would create a
 * cycle that throws at module-evaluation time given `index.ts`'s content-before-moderation
 * export order.
 */
export const contentDiffTranslationSchema = contentAuthoringTranslationSchema.extend({
  bodyHtml: z.string().nullable(),
});
export type ContentDiffTranslation = z.infer<typeof contentDiffTranslationSchema>;

/**
 * One side of the diff — `live` and `pending` are both this exact shape so the admin UI
 * can compare them field-for-field with no server-side diff computation.
 */
export const contentDiffPayloadSchema = contentAuthoringDetailResponseSchema
  .omit({ latestReview: true, translations: true })
  .extend({ translations: z.array(contentDiffTranslationSchema) });
export type ContentDiffPayload = z.infer<typeof contentDiffPayloadSchema>;

/**
 * `pending` reflects the `content_revisions` snapshot AS STAGED at the time of this read
 * — a later edit before the moderator decides changes what a subsequent call returns.
 */
export const contentDiffResponseSchema = z.object({
  live: contentDiffPayloadSchema,
  pending: contentDiffPayloadSchema,
});
export type ContentDiffResponse = z.infer<typeof contentDiffResponseSchema>;

/** Public CDN URL for one responsive variant — no object keys or signed URLs. */
export const contentPublicCoverVariantSchema = z.object({
  label: mediaVariantLabelSchema,
  format: mediaVariantFormatSchema,
  url: z.url(),
});
export type ContentPublicCoverVariant = z.infer<typeof contentPublicCoverVariantSchema>;

/** Hydrated cover on public content reads when `coverMediaId` is a ready asset. */
export const contentPublicCoverSchema = z.object({
  blurhash: z.string().nullable(),
  variants: z.array(contentPublicCoverVariantSchema),
});
export type ContentPublicCover = z.infer<typeof contentPublicCoverSchema>;

/**
 * `content_media.caption` — the house per-locale JSONB map (docs/04-DATA-MODEL.md § 4:
 * "captions never searched, never slugged, never queried by locale"), not translation
 * rows. Every locale key is optional; returned verbatim, never resolved to one locale
 * server-side (docs/05-API.md § Gallery).
 */
export const galleryCaptionSchema = z.partialRecord(localeCodeSchema, z.string().min(1));
export type GalleryCaption = z.infer<typeof galleryCaptionSchema>;

/**
 * Hydrated `content_media` row on both `GET /content/mine/{id}` and `GET /content/{slug}`
 * — deliberately the same shape on both reads, unlike `cover` (docs/05-API.md § Gallery).
 * Omitted from the array entirely when the underlying asset isn't `ready` or has no
 * qualifying `sm`/`md`/`lg` variant, same rule `cover` uses.
 */
export const contentGalleryItemSchema = z.object({
  mediaId: z.uuid(),
  sortOrder: z.number().int().nonnegative(),
  blurhash: z.string().nullable(),
  variants: z.array(contentPublicCoverVariantSchema),
  caption: galleryCaptionSchema,
});
export type ContentGalleryItem = z.infer<typeof contentGalleryItemSchema>;

/**
 * `PUT /content/{id}/media` — full-array replacement, never a separate attach/detach/
 * reorder trio (docs/05-API.md § Gallery). `sortOrder` is never client-supplied — like
 * `putPathItemsRequestSchema`, it is the array index at write time.
 */
export const putContentMediaItemInputSchema = z.strictObject({
  mediaId: z.uuid(),
  caption: galleryCaptionSchema.optional(),
});
export type PutContentMediaItemInput = z.infer<typeof putContentMediaItemInputSchema>;

export const putContentMediaRequestSchema = z.strictObject({
  items: z.array(putContentMediaItemInputSchema),
});
export type PutContentMediaRequest = z.infer<typeof putContentMediaRequestSchema>;

/** Response for `PUT /content/{id}/media` — the freshly written gallery, hydrated. */
export const contentGalleryResponseSchema = z.object({
  gallery: z.array(contentGalleryItemSchema),
});
export type ContentGalleryResponse = z.infer<typeof contentGalleryResponseSchema>;

/**
 * `GET /content/mine/{id}` response, with `gallery` composed in at the controller layer
 * (not part of `contentAuthoringDetailResponseSchema` itself — `ContentService` and its
 * private mapping functions are out of this task's file scope, see the module's own
 * `content-media.controller.ts`).
 */
export const contentMineDetailResponseSchema = contentAuthoringDetailResponseSchema.extend({
  gallery: z.array(contentGalleryItemSchema),
});
export type ContentMineDetailResponse = z.infer<typeof contentMineDetailResponseSchema>;

/**
 * `GET /content/{slug}` — the resolved translation plus the three-step locale-fallback
 * outcome (docs/03-ARCHITECTURE.md § Internationalisation). `locale` is the locale
 * actually served; `translationFallback` is required, never optional, so clients cannot
 * silently skip the "not available in your language" marker.
 */
export const contentDetailResponseSchema = z.object({
  id: z.uuid(),
  type: contentTypeSchema,
  status: contentStatusSchema,
  categoryId: z.uuid(),
  authorId: z.uuid(),
  coverMediaId: z.uuid().nullable(),
  videoProvider: videoProviderSchema.nullable(),
  videoUrl: z.url().nullable(),
  videoId: z.string().nullable(),
  videoDurationSeconds: z.number().int().nonnegative().nullable(),
  accessLevel: accessLevelSchema,
  originalLocale: localeCodeSchema,
  locale: localeCodeSchema,
  translationFallback: z.boolean(),
  title: z.string(),
  slug: z.string(),
  summary: z.string().nullable(),
  bodyHtml: z.string(),
  readingTimeMinutes: z.number().int().nonnegative().nullable(),
  viewCount: z.number().int().nonnegative(),
  publishedAt: z.iso.datetime().nullable(),
  cover: contentPublicCoverSchema.optional(),
  gallery: z.array(contentGalleryItemSchema),
});
export type ContentDetailResponse = z.infer<typeof contentDetailResponseSchema>;

/** `GET /content` list row — same locale-resolution contract as the detail response. */
export const contentListItemSchema = z.object({
  id: z.uuid(),
  type: contentTypeSchema,
  categoryId: z.uuid(),
  authorId: z.uuid(),
  coverMediaId: z.uuid().nullable(),
  accessLevel: accessLevelSchema,
  originalLocale: localeCodeSchema,
  locale: localeCodeSchema,
  translationFallback: z.boolean(),
  title: z.string(),
  slug: z.string(),
  summary: z.string().nullable(),
  readingTimeMinutes: z.number().int().nonnegative().nullable(),
  viewCount: z.number().int().nonnegative(),
  publishedAt: z.iso.datetime().nullable(),
  cover: contentPublicCoverSchema.optional(),
});
export type ContentListItem = z.infer<typeof contentListItemSchema>;

/** `GET /content` query filters (docs/05-API.md § Content — public reads). */
export const contentListQuerySchema = z.object({
  type: contentTypeSchema.optional(),
  categoryId: z.uuid().optional(),
  tag: z.string().optional(),
  authorId: z.uuid().optional(),
  q: z.string().optional(),
  locale: localeCodeSchema.optional(),
});
export type ContentListQuery = z.infer<typeof contentListQuerySchema>;

export const contentListResponseSchema = z.object({
  data: z.array(contentListItemSchema),
  meta: cursorPaginationMetaSchema,
});
export type ContentListResponse = z.infer<typeof contentListResponseSchema>;

/** `GET /content/mine` query (docs/05-API.md § Content — authoring). */
export const contentMineQuerySchema = z.object({
  limit: z.coerce.number().int().optional(),
  cursor: z.string().optional(),
});
export type ContentMineQuery = z.infer<typeof contentMineQuerySchema>;

/** `GET /content/mine` — own items for the authenticated teacher. */
export const contentMineResponseSchema = z.object({
  data: z.array(contentAuthoringItemSchema),
  meta: cursorPaginationMetaSchema,
});
export type ContentMineResponse = z.infer<typeof contentMineResponseSchema>;
