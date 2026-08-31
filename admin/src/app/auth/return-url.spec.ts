import { DefaultUrlSerializer } from '@angular/router';
import { describe, expect, it } from 'vitest';

import { RETURN_URL_QUERY_PARAM, sanitizeReturnUrl } from './return-url';

const KNOWHUB_ORIGIN = 'https://knowhub.app';
const routerUrlSerializer = new DefaultUrlSerializer();

/**
 * `Router.navigateByUrl` does not navigate to the string it is given — it navigates to
 * `UrlSerializer.serialize(UrlSerializer.parse(x))`. Checking `sanitizeReturnUrl`'s
 * return value with a plain `new URL(...)` cannot see that: native URL resolution has no
 * concept of Angular's `(` auxiliary-outlet syntax, so it never notices that
 * `/(//evil.com` round-trips to `//evil.com` inside the router. This mirrors the
 * router's own transformation so the test checks what the real sink resolves to.
 */
function originAfterRouterResolves(candidate: string): string {
  const tree = routerUrlSerializer.parse(candidate);
  const normalized = routerUrlSerializer.serialize(tree);
  return new URL(normalized, KNOWHUB_ORIGIN).origin;
}

// The property under test: whatever `sanitizeReturnUrl` returns, once it reaches
// `navigateByUrl`, must resolve to the app's own origin — never anywhere else. Includes
// every family the reviews named: the `(` auxiliary-outlet-group bypass (with and
// without control characters mixed in), the bare control-character shapes, the classic
// open-redirect shapes, and two that are not actually dangerous once verified against
// the real sink (percent-encoded slash pair, a dot-segment path, and a returnUrl nested
// inside a returnUrl) but are worth pinning down explicitly.
const NEVER_LEAVES_THE_APP_ORIGIN = [
  '//evil.com',
  '/\\evil.com',
  'https://evil.com',
  'javascript:alert(1)',
  '/\t/evil.com',
  '/\r/evil.com',
  '/\n/evil.com',
  '/\t\r\n/evil.com',
  '/(//evil.com',
  '/(//evil.com)',
  '/(\t//evil.com',
  '/\t(//evil.com',
  '/(\r//evil.com',
  '/(\n//evil.com',
  '/%2F%2Fevil.com',
  '/..//evil.com',
  '/foo?returnUrl=https://evil.com',
];

describe('sanitizeReturnUrl', () => {
  it.each(NEVER_LEAVES_THE_APP_ORIGIN)(
    'never lets the router resolve %j off the app origin',
    (input) => {
      const sanitized = sanitizeReturnUrl(input);
      expect(originAfterRouterResolves(sanitized)).toBe(KNOWHUB_ORIGIN);
    },
  );

  it.each(['/profile', '/moderation/content/123', '/tests/abc/attempt?lang=uz'])(
    'passes a legitimate app-internal path %j through unchanged',
    (input) => {
      expect(sanitizeReturnUrl(input)).toBe(input);
    },
  );

  it('strips a stray control character from an otherwise safe path', () => {
    expect(sanitizeReturnUrl('/pro\tfile')).toBe('/profile');
  });

  it('falls back to / when absent', () => {
    expect(sanitizeReturnUrl(null)).toBe('/');
    expect(sanitizeReturnUrl(undefined)).toBe('/');
    expect(sanitizeReturnUrl('')).toBe('/');
  });

  it('rejects a path that does not start with /', () => {
    expect(sanitizeReturnUrl('profile')).toBe('/');
  });

  it('falls back to / when the router cannot parse the candidate at all', () => {
    // `%` not followed by two hex digits is not valid percent-encoding.
    expect(sanitizeReturnUrl('/%/evil.com')).toBe('/');
  });
});

describe('RETURN_URL_QUERY_PARAM', () => {
  it('is the single shared param name', () => {
    expect(RETURN_URL_QUERY_PARAM).toBe('returnUrl');
  });
});
