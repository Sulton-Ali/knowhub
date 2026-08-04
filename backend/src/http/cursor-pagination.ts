import { cursorPaginationMetaSchema, type CursorPaginationMeta } from '@knowhub/contracts';

import { CURSOR_PAGE_DEFAULT_LIMIT, CURSOR_PAGE_MAX_LIMIT } from './http.constants';

export class InvalidCursorError extends Error {
  override readonly name = 'InvalidCursorError';
}

export function clampCursorLimit(limit: number | undefined): number {
  if (limit === undefined || Number.isNaN(limit)) {
    return CURSOR_PAGE_DEFAULT_LIMIT;
  }
  const floored = Math.floor(limit);
  if (floored < 1) {
    return CURSOR_PAGE_DEFAULT_LIMIT;
  }
  return Math.min(floored, CURSOR_PAGE_MAX_LIMIT);
}

export function encodeCursor(payload: Record<string, unknown>): string {
  const json = JSON.stringify(payload);
  return Buffer.from(json, 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): Record<string, unknown> {
  const trimmed = cursor.trim();
  if (!trimmed) {
    throw new InvalidCursorError('Cursor is empty.');
  }
  try {
    const json = Buffer.from(trimmed, 'base64url').toString('utf8');
    const parsed: unknown = JSON.parse(json);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new InvalidCursorError('Cursor payload must be a JSON object.');
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof InvalidCursorError) {
      throw error;
    }
    throw new InvalidCursorError('Cursor is not valid base64url JSON.');
  }
}

export type BuildCursorPageOptions<T> = {
  items: T[];
  limit: number;
  toCursorPayload: (item: T) => Record<string, unknown>;
};

export type CursorPageResult<T> = {
  data: T[];
  meta: CursorPaginationMeta;
};

/**
 * Builds a cursor page from `limit + 1` rows (or fewer at end of collection).
 */
export function buildCursorPage<T>(options: BuildCursorPageOptions<T>): CursorPageResult<T> {
  const limit = clampCursorLimit(options.limit);
  const slice = options.items.slice(0, limit);
  const hasMore = options.items.length > limit;
  const last = slice.at(-1);

  const meta: CursorPaginationMeta = {
    hasMore,
    ...(hasMore && last !== undefined
      ? { nextCursor: encodeCursor(options.toCursorPayload(last)) }
      : {}),
  };

  return {
    data: slice,
    meta: cursorPaginationMetaSchema.parse(meta),
  };
}
