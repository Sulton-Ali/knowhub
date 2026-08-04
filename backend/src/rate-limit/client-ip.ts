import type { Request } from 'express';

/**
 * Client IP for rate limiting. Prefer the leftmost `X-Forwarded-For` hop when present
 * (API sits behind Caddy in production — see `docs/07-DEVOPS.md`).
 */
export function getClientIp(req: Pick<Request, 'ip' | 'ips' | 'headers'>): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) {
      return first;
    }
  }
  if (Array.isArray(forwarded) && forwarded[0]) {
    return forwarded[0].trim();
  }
  if (req.ips.length > 0) {
    return req.ips[0] ?? 'unknown';
  }
  return req.ip ?? 'unknown';
}
