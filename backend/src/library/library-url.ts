import { createHash } from 'node:crypto';

/**
 * Normalises a library link URL before hashing (docs/04-DATA-MODEL.md § 5 — Library).
 * Tracking params (`utm_*`, `fbclid`) are dropped; other query keys are kept.
 */
export function normalizeLibraryUrl(rawUrl: string): string {
  const url = new URL(rawUrl);
  url.hostname = stripWww(url.hostname.toLowerCase());

  const params = new URLSearchParams(url.search);
  for (const key of [...params.keys()]) {
    const lower = key.toLowerCase();
    if (lower.startsWith('utm_') || lower === 'fbclid') {
      params.delete(key);
    }
  }
  const search = params.toString();
  url.search = search.length > 0 ? `?${search}` : '';
  url.hash = '';

  let pathname = url.pathname;
  if (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.replace(/\/+$/, '');
  }

  return serializeUrl(url.protocol, url.hostname, url.port, pathname, url.search);
}

/** SHA-256 hex digest of the normalised URL string (stored as `url_hash`). */
export function hashLibraryUrl(rawUrl: string): string {
  const normalised = normalizeLibraryUrl(rawUrl);
  return createHash('sha256').update(normalised, 'utf8').digest('hex');
}

function stripWww(hostname: string): string {
  return hostname.startsWith('www.') ? hostname.slice(4) : hostname;
}

function serializeUrl(
  protocol: string,
  hostname: string,
  port: string,
  pathname: string,
  search: string,
): string {
  const defaultPort =
    (protocol === 'https:' && port === '443') || (protocol === 'http:' && port === '80');
  const portPart = port.length > 0 && !defaultPort ? `:${port}` : '';
  return `${protocol}//${hostname}${portPart}${pathname}${search}`;
}
