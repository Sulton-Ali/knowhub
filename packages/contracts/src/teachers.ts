import { z } from 'zod';

import { cursorPaginationMetaSchema } from './cursor-pagination.js';
import { contentListResponseSchema } from './content.js';

/**
 * Public teacher reads (docs/05-API.md § Content — public reads: `/teachers`, `/teachers/{id}`).
 */

export const teacherPublicSummarySchema = z.object({
  id: z.uuid(),
  firstName: z.string(),
  lastName: z.string(),
  displayName: z.string(),
  headline: z.string().nullable(),
  avatarMediaId: z.uuid().nullable(),
  followerCount: z.number().int().nonnegative(),
});
export type TeacherPublicSummary = z.infer<typeof teacherPublicSummarySchema>;

export const teachersPublicListQuerySchema = z.object({
  limit: z.coerce.number().int().optional(),
  cursor: z.string().optional(),
});
export type TeachersPublicListQuery = z.infer<typeof teachersPublicListQuerySchema>;

export const teachersPublicListResponseSchema = z.object({
  data: z.array(teacherPublicSummarySchema),
  meta: cursorPaginationMetaSchema,
});
export type TeachersPublicListResponse = z.infer<typeof teachersPublicListResponseSchema>;

export const teacherPublicProfileSchema = teacherPublicSummarySchema.extend({
  content: contentListResponseSchema,
});
export type TeacherPublicProfile = z.infer<typeof teacherPublicProfileSchema>;
