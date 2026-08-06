import { describe, expect, it } from 'vitest';

import { parseContentMineResponse } from './content-authoring.schemas';

describe('parseContentMineResponse', () => {
  it('parses a last page: hasMore false and no nextCursor key at all', () => {
    const raw = { data: [], meta: { hasMore: false } };
    const result = parseContentMineResponse(raw);
    expect(result).toEqual({ data: [], meta: { hasMore: false } });
    expect(result.meta.nextCursor).toBeUndefined();
  });

  it('parses a page with a real cursor string', () => {
    const raw = { data: [], meta: { hasMore: true, nextCursor: 'abc123' } };
    const result = parseContentMineResponse(raw);
    expect(result).toEqual({ data: [], meta: { hasMore: true, nextCursor: 'abc123' } });
  });

  it('rejects a non-string nextCursor', () => {
    const raw = { data: [], meta: { hasMore: true, nextCursor: 42 } };
    expect(() => parseContentMineResponse(raw)).toThrow();
  });
});
