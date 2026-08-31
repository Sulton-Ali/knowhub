/// <reference types="node" />
import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { AUTH_PROXY_CONTEXT } = require('../../dev-proxy/auth-proxy-context.cjs') as {
  AUTH_PROXY_CONTEXT: string;
};

/**
 * Mirrors Vite's own context match for a '^'-prefixed proxy context
 * (`doesProxyContextMatchUrl`): `new RegExp(context).test(url)`.
 */
function matchesAuthContext(url: string): boolean {
  return new RegExp(AUTH_PROXY_CONTEXT).test(url);
}

describe('AUTH_PROXY_CONTEXT', () => {
  it('matches /auth itself and its UI/API subpaths', () => {
    expect(matchesAuthContext('/auth')).toBe(true);
    expect(matchesAuthContext('/auth?redirect=/')).toBe(true);
    expect(matchesAuthContext('/auth/sign-in')).toBe(true);
    expect(matchesAuthContext('/auth/sign-up/email')).toBe(true);
    expect(matchesAuthContext('/auth/get-session')).toBe(true);
  });

  it('never matches /author routes, even though they share the "/auth" prefix', () => {
    expect(matchesAuthContext('/author/content')).toBe(false);
    expect(matchesAuthContext('/author/library')).toBe(false);
    expect(matchesAuthContext('/author/paths')).toBe(false);
    expect(matchesAuthContext('/authors')).toBe(false);
  });
});
