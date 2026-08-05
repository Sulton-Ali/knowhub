'use strict';

/** Phase 1 Done-when: full GET/HEAD of these paths must serve Angular, not Nest. */
const AUTH_UI_PATHS = new Set([
  '/auth/sign-in',
  '/auth/sign-up',
  '/auth/verify-email',
  '/auth/forgot-password',
  '/auth/reset-password',
]);

/**
 * @param {import('http').IncomingMessage} req
 * @returns {string | undefined} Path for the dev server to serve when bypassing proxy; undefined to proxy.
 */
function bypassAuthUiProxy(req) {
  const method = (req.method ?? '').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return undefined;
  }

  const rawUrl = req.url ?? '';
  let path = rawUrl.split('?')[0] ?? '';
  if (path.length > 1 && path.endsWith('/')) {
    path = path.slice(0, -1);
  }

  if (AUTH_UI_PATHS.has(path)) {
    return path;
  }

  return undefined;
}

module.exports = { AUTH_UI_PATHS, bypassAuthUiProxy };
