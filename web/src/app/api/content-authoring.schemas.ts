import {
  contentAuthoringItemSchema,
  contentMineResponseSchema,
  type ContentAuthoringItem,
  type ContentMineQuery,
  type ContentMineResponse,
} from '@knowhub/contracts';

export type { ContentAuthoringItem, ContentMineQuery, ContentMineResponse };

export function parseContentAuthoringItem(raw: unknown): ContentAuthoringItem {
  return contentAuthoringItemSchema.parse(raw);
}

export function parseContentMineResponse(raw: unknown): ContentMineResponse {
  return contentMineResponseSchema.parse(raw);
}
