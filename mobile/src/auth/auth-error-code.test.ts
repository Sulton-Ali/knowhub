import { resolveAuthErrorKey } from './auth-error-code';

describe('resolveAuthErrorKey', () => {
  it('maps a direct known code', () => {
    expect(resolveAuthErrorKey({ code: 'INVALID_EMAIL_OR_PASSWORD' })).toBe(
      'authErrors.INVALID_EMAIL_OR_PASSWORD',
    );
  });

  it('maps TOKEN_EXPIRED to the INVALID_TOKEN key', () => {
    expect(resolveAuthErrorKey({ code: 'TOKEN_EXPIRED' })).toBe('authErrors.INVALID_TOKEN');
  });

  it('reads a code nested under body.error.code', () => {
    expect(resolveAuthErrorKey({ body: { error: { code: 'USER_ALREADY_EXISTS' } } })).toBe(
      'authErrors.USER_ALREADY_EXISTS',
    );
  });

  it('reads a code nested under body.code', () => {
    expect(resolveAuthErrorKey({ body: { code: 'EMAIL_NOT_VERIFIED' } })).toBe(
      'authErrors.EMAIL_NOT_VERIFIED',
    );
  });

  it('maps status 429 to RATE_LIMITED when no code is present', () => {
    expect(resolveAuthErrorKey({ status: 429 })).toBe('authErrors.RATE_LIMITED');
  });

  it('falls back to INTERNAL_ERROR for an unrecognised code', () => {
    expect(resolveAuthErrorKey({ code: 'SOMETHING_NEW' })).toBe('authErrors.INTERNAL_ERROR');
  });

  it('falls back to INTERNAL_ERROR for a non-object error', () => {
    expect(resolveAuthErrorKey(undefined)).toBe('authErrors.INTERNAL_ERROR');
    expect(resolveAuthErrorKey('plain string')).toBe('authErrors.INTERNAL_ERROR');
  });
});
