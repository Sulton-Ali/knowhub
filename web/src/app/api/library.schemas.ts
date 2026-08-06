import {
  libraryDetailResponseSchema,
  libraryListResponseSchema,
  type LibraryDetailResponse,
  type LibraryListResponse,
} from '@knowhub/contracts';

export type { LibraryDetailResponse, LibraryListResponse };

export function parseLibraryListResponse(raw: unknown): LibraryListResponse {
  return libraryListResponseSchema.parse(raw);
}

export function parseLibraryDetailResponse(raw: unknown): LibraryDetailResponse {
  return libraryDetailResponseSchema.parse(raw);
}
