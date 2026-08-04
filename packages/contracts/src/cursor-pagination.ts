import { z } from 'zod';

/** Cursor pagination meta for collection responses (docs/05-API.md § Success — collections). */
export const cursorPaginationMetaSchema = z.object({
  nextCursor: z.string().optional(),
  hasMore: z.boolean(),
});

export const searchPaginationMetaSchema = cursorPaginationMetaSchema.extend({
  totalHits: z.number().int().nonnegative(),
  degraded: z.boolean(),
});

export type CursorPaginationMeta = z.infer<typeof cursorPaginationMetaSchema>;
export type SearchPaginationMeta = z.infer<typeof searchPaginationMetaSchema>;
