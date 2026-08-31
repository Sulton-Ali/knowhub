import { describe, expect, it } from 'vitest';

import { RETURN_URL_QUERY_PARAM, sanitizeReturnUrl } from './return-url';

describe('sanitizeReturnUrl', () => {
  it('keeps a plain app-internal path', () => {
    expect(sanitizeReturnUrl('/profile')).toBe('/profile');
  });

  it('keeps an app-internal path with a query string', () => {
    expect(sanitizeReturnUrl('/tests/abc/attempt?lang=uz')).toBe('/tests/abc/attempt?lang=uz');
  });

  it('falls back to / when absent', () => {
    expect(sanitizeReturnUrl(null)).toBe('/');
    expect(sanitizeReturnUrl(undefined)).toBe('/');
    expect(sanitizeReturnUrl('')).toBe('/');
  });

  it('rejects a protocol-relative URL', () => {
    expect(sanitizeReturnUrl('//evil.com')).toBe('/');
  });

  it('rejects an absolute URL with a scheme', () => {
    expect(sanitizeReturnUrl('https://evil.com')).toBe('/');
  });

  it('rejects a javascript: URI', () => {
    expect(sanitizeReturnUrl('javascript:alert(1)')).toBe('/');
  });

  it('rejects a backslash disguised as a protocol-relative jump', () => {
    expect(sanitizeReturnUrl('/\\evil')).toBe('/');
  });

  it('rejects a path that does not start with /', () => {
    expect(sanitizeReturnUrl('profile')).toBe('/');
  });
});

describe('RETURN_URL_QUERY_PARAM', () => {
  it('is the single shared param name', () => {
    expect(RETURN_URL_QUERY_PARAM).toBe('returnUrl');
  });
});
