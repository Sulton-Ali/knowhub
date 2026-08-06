import { searchResponseSchema, type SearchResponse } from '@knowhub/contracts';

export type { SearchResponse };

export function parseSearchResponse(raw: unknown): SearchResponse {
  return searchResponseSchema.parse(raw);
}
