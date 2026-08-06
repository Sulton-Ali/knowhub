import { z } from 'zod';

import { contentTypeSchema } from './content.js';
import { searchPaginationMetaSchema } from './cursor-pagination.js';
import { libraryItemTypeSchema } from './library.js';
import { localeCodeSchema } from './locale.js';

/**
 * `GET /search` (docs/05-API.md § Search, ADR-002). Queries Meilisearch, hydrates hits
 * from Postgres, and re-checks visibility before responding — this contract only
 * describes the wire shape, not that flow.
 *
 * `meta` reuses `searchPaginationMetaSchema` (`cursor-pagination.ts`) — it already
 * carries `nextCursor`/`hasMore`/`totalHits`/`degraded`, so no parallel type is added
 * here.
 */

/**
 * `type` filters by entity kind — the same `kind` discriminator the result union uses
 * below, defined once here so neither side redeclares the literals. `?type=content`
 * returns posts/videos/galleries only, `?type=library` returns library links only, and
 * an absent `type` searches both.
 */
export const SEARCH_KINDS = ['content', 'library'] as const;
export const searchKindSchema = z.enum(SEARCH_KINDS);
export type SearchKind = z.infer<typeof searchKindSchema>;

export const searchQuerySchema = z.object({
  q: z.string().min(1),
  type: searchKindSchema.optional(),
  categoryId: z.uuid().optional(),
  tag: z.string().optional(),
  limit: z.coerce.number().int().optional(),
  cursor: z.string().optional(),
});
export type SearchQuery = z.infer<typeof searchQuerySchema>;

/**
 * `highlight` is optional — present only on non-degraded responses (docs/05-API.md
 * § Search: "`highlight` is present only in non-degraded responses").
 */
export const searchContentResultSchema = z.object({
  kind: z.literal(SEARCH_KINDS[0]),
  id: z.uuid(),
  type: contentTypeSchema,
  title: z.string(),
  summary: z.string().nullable(),
  slug: z.string(),
  locale: localeCodeSchema,
  highlight: z.string().optional(),
});
export type SearchContentResult = z.infer<typeof searchContentResultSchema>;

export const searchLibraryResultSchema = z.object({
  kind: z.literal(SEARCH_KINDS[1]),
  id: z.uuid(),
  itemType: libraryItemTypeSchema,
  title: z.string(),
  url: z.url(),
  highlight: z.string().optional(),
});
export type SearchLibraryResult = z.infer<typeof searchLibraryResultSchema>;

export const searchResultSchema = z.discriminatedUnion('kind', [
  searchContentResultSchema,
  searchLibraryResultSchema,
]);
export type SearchResult = z.infer<typeof searchResultSchema>;

export const searchResponseSchema = z.object({
  data: z.array(searchResultSchema),
  meta: searchPaginationMetaSchema,
});
export type SearchResponse = z.infer<typeof searchResponseSchema>;
