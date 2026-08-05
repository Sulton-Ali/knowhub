import { describe, expect, it } from 'vitest';

import { resolveAuthErrorTranslocoKey } from './auth-error-code';

describe('resolveAuthErrorTranslocoKey', () => {
  it('maps known auth error codes', () => {
    expect(resolveAuthErrorTranslocoKey({ code: 'INVALID_EMAIL_OR_PASSWORD' })).toBe(
      'authErrors.INVALID_EMAIL_OR_PASSWORD',
    );
  });

  it('maps nested API envelope codes', () => {
    expect(
      resolveAuthErrorTranslocoKey({
        body: { error: { code: 'USER_ALREADY_EXISTS' } },
      }),
    ).toBe('authErrors.USER_ALREADY_EXISTS');
  });

  it('falls back to internal error', () => {
    expect(resolveAuthErrorTranslocoKey(new Error('network'))).toBe('authErrors.INTERNAL_ERROR');
  });

  it('maps HTTP 429 to rate limited', () => {
    expect(resolveAuthErrorTranslocoKey({ status: 429 })).toBe('authErrors.RATE_LIMITED');
  });

  it('maps TOKEN_EXPIRED to the invalid token message', () => {
    expect(resolveAuthErrorTranslocoKey({ code: 'TOKEN_EXPIRED' })).toBe(
      'authErrors.INVALID_TOKEN',
    );
  });
});
