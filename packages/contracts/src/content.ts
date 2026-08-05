import { z } from 'zod';

import { cursorPaginationMetaSchema } from './cursor-pagination.js';
import { localeCodeSchema } from './locale.js';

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

/** Opaque ProseMirror document. Structure is validated elsewhere against an allow-list. */
export const proseMirrorJsonSchema = z.record(z.string(), z.unknown());
export type ProseMirrorJson = z.infer<typeof proseMirrorJsonSchema>;

export const createContentRequestSchema = z.strictObject({
  type: contentTypeSchema,
  categoryId: z.uuid(),
  originalLocale: localeCodeSchema,
  videoUrl: z.url().optional(),
});
export type CreateContentRequest = z.infer<typeof createContentRequestSchema>;

export const patchContentRequestSchema = z.strictObject({
  categoryId: z.uuid().optional(),
  coverMediaId: z.uuid().optional(),
  videoUrl: z.url().optional(),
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
});
export type ContentDetailResponse = z.infer<typeof contentDetailResponseSchema>;

/** `GET /content` list row — same locale-resolution contract as the detail response. */
export const contentListItemSchema = z.object({
  id: z.uuid(),
  type: contentTypeSchema,
  categoryId: z.uuid(),
  authorId: z.uuid(),
  coverMediaId: z.uuid().nullable(),
  originalLocale: localeCodeSchema,
  locale: localeCodeSchema,
  translationFallback: z.boolean(),
  title: z.string(),
  slug: z.string(),
  summary: z.string().nullable(),
  readingTimeMinutes: z.number().int().nonnegative().nullable(),
  viewCount: z.number().int().nonnegative(),
  publishedAt: z.iso.datetime().nullable(),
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
