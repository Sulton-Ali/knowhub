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

  // The URL Standard strips ASCII tab/CR/LF from a URL string *before* parsing, so a
  // browser resolving `/\t/evil.com` against the app origin sees `//evil.com` — a
  // protocol-relative jump — even though the raw string starts with a single `/`.
  // `new URL('/\t/evil.com', 'https://knowhub.app').href === 'https://evil.com/'`
  // confirms this; the old code, which only checked the raw string, let it through.
  it('rejects a tab-obscured protocol-relative jump', () => {
    expect(sanitizeReturnUrl('/\t/evil.com')).toBe('/');
  });

  it('rejects a carriage-return-obscured protocol-relative jump', () => {
    expect(sanitizeReturnUrl('/\r/evil.com')).toBe('/');
  });

  it('rejects a newline-obscured protocol-relative jump', () => {
    expect(sanitizeReturnUrl('/\n/evil.com')).toBe('/');
  });

  it('rejects a protocol-relative jump obscured by control characters mid-string', () => {
    expect(sanitizeReturnUrl('/\t\r\n/evil.com')).toBe('/');
  });

  it('strips a stray control character from an otherwise safe path', () => {
    expect(sanitizeReturnUrl('/pro\tfile')).toBe('/profile');
  });

  // Percent-encoded slashes are never decoded before a browser checks for a
  // protocol-relative prefix, so this stays a same-origin path — pass it through.
  it('passes through a percent-encoded slash pair unchanged (stays same-origin)', () => {
    expect(sanitizeReturnUrl('/%2F%2Fevil.com')).toBe('/%2F%2Fevil.com');
  });

  // Dot-segment removal happens inside the path, not at the authority boundary; a
  // leading single `/` still resolves same-origin, so this is harmless too.
  it('passes through a dot-segment path unchanged (stays same-origin)', () => {
    expect(sanitizeReturnUrl('/..//evil.com')).toBe('/..//evil.com');
  });

  // A nested `returnUrl` is just query-string text on our own path — nothing re-parses
  // or redirects using it, so it is harmless and passed through.
  it('passes through a nested returnUrl query param unchanged (harmless text)', () => {
    expect(sanitizeReturnUrl('/foo?returnUrl=https://evil.com')).toBe(
      '/foo?returnUrl=https://evil.com',
    );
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
