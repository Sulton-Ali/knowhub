'use strict';

/**
 * Angular's dev-server proxy delegates context matching to Vite. Vite matches a plain
 * string context with `url.startsWith(context)` — so a context of '/auth' also matches
 * '/author/content', '/authors', etc., because those paths start with the string '/auth'.
 *
 * A context that starts with '^' is instead used as a regular expression tested against
 * the full request url (see Vite's `doesProxyContextMatchUrl`). Anchoring the boundary
 * this way keeps the match to '/auth' itself, '/auth/...' and '/auth?...' — never
 * '/author...' — without maintaining a per-page whitelist.
 */
const AUTH_PROXY_CONTEXT = '^/auth(?:/|$|\\?)';

module.exports = { AUTH_PROXY_CONTEXT };
