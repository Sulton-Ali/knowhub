import {
  categoriesResponseSchema,
  tagsResponseSchema,
  type CategoriesResponse,
  type TagsResponse,
} from '@knowhub/contracts';

export type { CategoriesResponse, TagsResponse };

export function parseCategoriesResponse(raw: unknown): CategoriesResponse {
  return categoriesResponseSchema.parse(raw);
}

export function parseTagsResponse(raw: unknown): TagsResponse {
  return tagsResponseSchema.parse(raw);
}
