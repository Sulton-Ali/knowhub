import { describe, expect, it } from 'vitest';

import { isCodeUniqueViolation } from './certificates.repository';

describe('isCodeUniqueViolation', () => {
  it('is true for a 23505 on the certificates_code_unique constraint', () => {
    expect(isCodeUniqueViolation({ code: '23505', constraint: 'certificates_code_unique' })).toBe(
      true,
    );
  });

  it('is true when the pg error is wrapped in `cause`', () => {
    const wrapped = new Error('insert failed') as Error & { cause: unknown };
    wrapped.cause = { code: '23505', constraint: 'certificates_code_unique' };
    expect(isCodeUniqueViolation(wrapped)).toBe(true);
  });

  it('is false for a 23505 on a DIFFERENT, unrelated constraint — must not burn a retry', () => {
    expect(isCodeUniqueViolation({ code: '23505', constraint: 'some_other_unique' })).toBe(false);
  });

  it('is false for a 23505 with NO constraint name at all — the flipped fallback', () => {
    expect(isCodeUniqueViolation({ code: '23505' })).toBe(false);
  });

  it('is false for an unrelated Postgres error code', () => {
    expect(isCodeUniqueViolation({ code: '23503', constraint: 'certificates_code_unique' })).toBe(
      false,
    );
  });

  it('is false for a plain Error with no pg error shape', () => {
    expect(isCodeUniqueViolation(new Error('boom'))).toBe(false);
  });
});
