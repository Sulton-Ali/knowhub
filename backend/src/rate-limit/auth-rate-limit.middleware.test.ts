import { describe, expect, it } from 'vitest';

import { matchAuthRateLimitRoute } from './auth-rate-limit.middleware';

describe('matchAuthRateLimitRoute', () => {
  it('matches sign-in email for the stricter auth bucket', () => {
    expect(matchAuthRateLimitRoute('/auth/sign-in/email')).toBe('sign-in-email');
  });

  it('matches sign-up email', () => {
    expect(matchAuthRateLimitRoute('/auth/sign-up/email')).toBe('sign-up-email');
  });

  it('matches password reset aliases', () => {
    expect(matchAuthRateLimitRoute('/auth/forget-password')).toBe('forget-password');
    expect(matchAuthRateLimitRoute('/auth/request-password-reset')).toBe('forget-password');
  });

  it('ignores unrelated auth paths', () => {
    expect(matchAuthRateLimitRoute('/auth/ok')).toBeUndefined();
  });
});
