import { z } from 'zod';

import {
  accessLevelSchema,
  contentListQuerySchema,
  contentListResponseSchema,
  contentStatusSchema,
  contentTypeSchema,
  cursorPaginationMetaSchema,
  localeCodeSchema,
  videoProviderSchema,
} from '@knowhub/contracts';

export {
  createContentRequestSchema,
  patchContentRequestSchema,
  upsertTranslationRequestSchema,
  contentListQuerySchema,
  contentListResponseSchema,
  contentDetailResponseSchema,
  type CreateContentRequest,
  type PatchContentRequest,
  type UpsertTranslationRequest,
  type ContentListQuery,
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

export const contentMineQuerySchema = z.object({
  limit: z.coerce.number().int().optional(),
  cursor: z.string().optional(),
});

export type ContentMineQuery = z.infer<typeof contentMineQuerySchema>;

export const contentMineResponseSchema = z.object({
  data: z.array(contentAuthoringItemSchema),
  meta: cursorPaginationMetaSchema,
});

export const localeParamSchema = localeCodeSchema;

export const contentPublicListQuerySchema = contentListQuerySchema.extend({
  limit: z.coerce.number().int().optional(),
  cursor: z.string().optional(),
});

export type ContentPublicListQuery = z.infer<typeof contentPublicListQuerySchema>;

export const teacherPublicSummarySchema = z.object({
  id: z.uuid(),
  firstName: z.string(),
  lastName: z.string(),
  displayName: z.string(),
  headline: z.string().nullable(),
  avatarMediaId: z.uuid().nullable(),
  followerCount: z.number().int().nonnegative(),
});

export const teacherPublicProfileSchema = teacherPublicSummarySchema.extend({
  content: contentListResponseSchema,
});

export type TeacherPublicProfile = z.infer<typeof teacherPublicProfileSchema>;

export type TeacherPublicSummary = z.infer<typeof teacherPublicSummarySchema>;

export const teachersPublicListResponseSchema = z.object({
  data: z.array(teacherPublicSummarySchema),
});
