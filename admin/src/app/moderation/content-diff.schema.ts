import { z } from 'zod';

/**
 * LOCAL mirror of `GET /moderation/content/{id}/diff`'s `{ live, pending }` response
 * (docs/05-API.md § Moderation (admin panel) — "GET /moderation/content/{id}/diff").
 *
 * The real contract — `contentDiffResponseSchema` in `packages/contracts/src/content.ts`
 * — lands on `main` with Phase 7 T4b (branch `phase-7/t4b-content-revisions`), not yet
 * merged as of this file. This schema is deliberately narrower than that one: it keeps
 * only the fields the diff view renders (a fixed set of scalar item fields, plus
 * `title`/`slug`/`summary`/`bodyHtml` per translation) and skips `bodyJson` and
 * `latestReview`, which the UI never reads. Swap the import in
 * `moderation-api.service.ts` for `@knowhub/contracts`'s `contentDiffResponseSchema` /
 * `ContentDiffResponse` once T4b merges, and delete this file.
 */
export const contentDiffTranslationSchema = z.object({
  locale: z.string(),
  title: z.string(),
  slug: z.string(),
  summary: z.string().nullable(),
  bodyHtml: z.string().nullable(),
});
export type ContentDiffTranslation = z.infer<typeof contentDiffTranslationSchema>;

export const contentDiffPayloadSchema = z.object({
  id: z.string(),
  type: z.string(),
  status: z.string(),
  categoryId: z.string(),
  authorId: z.string(),
  coverMediaId: z.string().nullable(),
  videoProvider: z.string().nullable(),
  videoUrl: z.string().nullable(),
  videoId: z.string().nullable(),
  videoDurationSeconds: z.number().nullable(),
  accessLevel: z.string(),
  originalLocale: z.string(),
  translations: z.array(contentDiffTranslationSchema),
});
export type ContentDiffPayload = z.infer<typeof contentDiffPayloadSchema>;

export const contentDiffResponseSchema = z.object({
  live: contentDiffPayloadSchema,
  pending: contentDiffPayloadSchema,
});
export type ContentDiffResponse = z.infer<typeof contentDiffResponseSchema>;
