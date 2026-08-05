import { z } from 'zod';

import {
  accessLevelSchema,
  contentStatusSchema,
  contentTypeSchema,
  localeCodeSchema,
  videoProviderSchema,
} from '@knowhub/contracts';

export {
  createContentRequestSchema,
  patchContentRequestSchema,
  upsertTranslationRequestSchema,
  type CreateContentRequest,
  type PatchContentRequest,
  type UpsertTranslationRequest,
} from '@knowhub/contracts';

export const contentTranslationSummarySchema = z.object({
  locale: localeCodeSchema,
  title: z.string(),
  slug: z.string(),
  summary: z.string().nullable(),
});

export const contentAuthoringItemSchema = z.object({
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
  translations: z.array(contentTranslationSummarySchema),
});

export type ContentAuthoringItem = z.infer<typeof contentAuthoringItemSchema>;

export const contentMineResponseSchema = z.object({
  data: z.array(contentAuthoringItemSchema),
});

export const localeParamSchema = localeCodeSchema;
