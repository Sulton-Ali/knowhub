import { z } from 'zod';

import {
  contentAuthoringDetailResponseSchema,
  contentAuthoringItemSchema,
  contentAuthoringTranslationSummarySchema,
  contentListQuerySchema,
  cursorPaginationMetaSchema,
  localeCodeSchema,
} from '@knowhub/contracts';

export {
  createContentRequestSchema,
  patchContentRequestSchema,
  upsertTranslationRequestSchema,
  contentListQuerySchema,
  contentListResponseSchema,
  contentDetailResponseSchema,
  contentAuthoringItemSchema,
  contentAuthoringDetailResponseSchema,
  contentAuthoringTranslationSummarySchema,
  type CreateContentRequest,
  type PatchContentRequest,
  type UpsertTranslationRequest,
  type ContentListQuery,
  type ContentAuthoringItem,
  type ContentAuthoringDetailResponse,
} from '@knowhub/contracts';

export const contentTranslationSummarySchema = contentAuthoringTranslationSummarySchema;

export type ContentAuthoringDetail = z.infer<typeof contentAuthoringDetailResponseSchema>;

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
