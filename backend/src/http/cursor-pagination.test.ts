import { describe, expect, it } from 'vitest';

import {
  buildCursorPage,
  clampCursorLimit,
  decodeCursor,
  encodeCursor,
  InvalidCursorError,
} from './cursor-pagination';
import { CURSOR_PAGE_DEFAULT_LIMIT, CURSOR_PAGE_MAX_LIMIT } from './http.constants';

describe('cursor pagination', () => {
  it('clamps limit to default and max from API docs', () => {
    expect(clampCursorLimit(undefined)).toBe(CURSOR_PAGE_DEFAULT_LIMIT);
    expect(clampCursorLimit(0)).toBe(CURSOR_PAGE_DEFAULT_LIMIT);
    expect(clampCursorLimit(50)).toBe(50);
    expect(clampCursorLimit(500)).toBe(CURSOR_PAGE_MAX_LIMIT);
  });

  it('round-trips opaque cursors', () => {
    const payload = { publishedAt: '2026-08-04T10:00:00Z', id: '0192-abc' };
    const encoded = encodeCursor(payload);
    expect(decodeCursor(encoded)).toEqual(payload);
  });

  it('rejects tampered and invalid cursors', () => {
    expect(() => decodeCursor('')).toThrow(InvalidCursorError);
    expect(() => decodeCursor('not-base64url!!!')).toThrow(InvalidCursorError);
    expect(() => decodeCursor(encodeCursor([] as unknown as Record<string, unknown>))).toThrow(
      InvalidCursorError,
    );
    const tampered = `${encodeCursor({ id: '1' })}x`;
    expect(() => decodeCursor(tampered)).toThrow(InvalidCursorError);
  });

  it('builds collection meta with nextCursor and hasMore', () => {
    const items = [
      { id: 'a', publishedAt: '2026-08-04T10:00:00Z' },
      { id: 'b', publishedAt: '2026-08-04T11:00:00Z' },
      { id: 'c', publishedAt: '2026-08-04T12:00:00Z' },
    ];
    const page = buildCursorPage({
      items,
      limit: 2,
      toCursorPayload: (item) => ({ publishedAt: item.publishedAt, id: item.id }),
    });

    expect(page.data).toHaveLength(2);
    expect(page.meta.hasMore).toBe(true);
    expect(page.meta.nextCursor).toBeDefined();
    expect(decodeCursor(page.meta.nextCursor!)).toEqual({
      publishedAt: '2026-08-04T11:00:00Z',
      id: 'b',
    });
  });

  it('omits nextCursor when there is no further page', () => {
    const page = buildCursorPage({
      items: [{ id: 'only' }],
      limit: 20,
      toCursorPayload: (item) => ({ id: item.id }),
    });
    expect(page.meta.hasMore).toBe(false);
    expect(page.meta.nextCursor).toBeUndefined();
  });
});
