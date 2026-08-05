import { describe, expect, it } from 'vitest';

import { interpretVerifyEmailQuery } from './verify-email-query';

describe('interpretVerifyEmailQuery', () => {
  it('treats post-redirect callback without token as success', () => {
    expect(interpretVerifyEmailQuery({ token: null, error: null })).toEqual({
      kind: 'redirect-success',
    });
  });

  it('maps better-auth redirect errors', () => {
    expect(interpretVerifyEmailQuery({ token: null, error: 'INVALID_TOKEN' })).toEqual({
      kind: 'redirect-error',
      errorCode: 'INVALID_TOKEN',
    });
  });

  it('keeps token for direct client verification', () => {
    expect(interpretVerifyEmailQuery({ token: 'abc', error: null })).toEqual({
      kind: 'verify-with-token',
      token: 'abc',
    });
  });

  it('prefers error over token when both are present', () => {
    expect(interpretVerifyEmailQuery({ token: 'abc', error: 'TOKEN_EXPIRED' })).toEqual({
      kind: 'redirect-error',
      errorCode: 'TOKEN_EXPIRED',
    });
  });
});
