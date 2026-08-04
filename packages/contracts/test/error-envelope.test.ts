import { describe, expect, it } from 'vitest';

import { ErrorCode } from '../src/error-code.js';
import { apiErrorEnvelopeSchema, cursorPaginationMetaSchema } from '../src/index.js';

describe('apiErrorEnvelopeSchema', () => {
  it('parses a documented error envelope', () => {
    const parsed = apiErrorEnvelopeSchema.safeParse({
      error: {
        code: ErrorCode.ATTEMPT_DEADLINE_PASSED,
        message: 'Attempt deadline has passed.',
        details: { deadlineAt: '2026-08-04T10:30:00Z' },
        requestId: '0192-abc',
      },
    });
    expect(parsed.success).toBe(true);
  });
});

describe('cursorPaginationMetaSchema', () => {
  it('parses collection meta', () => {
    const parsed = cursorPaginationMetaSchema.safeParse({
      nextCursor: 'eyJvIjo0MH0',
      hasMore: true,
    });
    expect(parsed.success).toBe(true);
  });
});
