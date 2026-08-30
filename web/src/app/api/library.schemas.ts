import {
  libraryDetailResponseSchema,
  libraryListResponseSchema,
  libraryMineResponseSchema,
  type LibraryDetailResponse,
  type LibraryListResponse,
  type LibraryMineResponse,
} from '@knowhub/contracts';

export type { LibraryDetailResponse, LibraryListResponse, LibraryMineResponse };

export function parseLibraryListResponse(raw: unknown): LibraryListResponse {
  return libraryListResponseSchema.parse(raw);
}

export function parseLibraryDetailResponse(raw: unknown): LibraryDetailResponse {
  return libraryDetailResponseSchema.parse(raw);
}

export function parseLibraryMineResponse(raw: unknown): LibraryMineResponse {
  return libraryMineResponseSchema.parse(raw);
}
