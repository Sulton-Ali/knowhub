import { z } from 'zod';

import { libraryListQuerySchema, localeCodeSchema } from '@knowhub/contracts';

export {
  createLibraryItemRequestSchema,
  patchLibraryItemRequestSchema,
  libraryListQuerySchema,
  libraryListResponseSchema,
  libraryDetailResponseSchema,
  libraryListItemSchema,
  libraryMineQuerySchema,
  libraryMineResponseSchema,
  libraryMineItemSchema,
  type CreateLibraryItemRequest,
  type PatchLibraryItemRequest,
  type LibraryListQuery,
  type LibraryListResponse,
  type LibraryDetailResponse,
  type LibraryListItem,
  type LibraryMineQuery,
  type LibraryMineResponse,
  type LibraryMineItem,
} from '@knowhub/contracts';

export const libraryPublicListQuerySchema = libraryListQuerySchema.extend({
  limit: z.coerce.number().int().optional(),
  cursor: z.string().optional(),
  locale: localeCodeSchema.optional(),
});

export type LibraryPublicListQuery = z.infer<typeof libraryPublicListQuerySchema>;
