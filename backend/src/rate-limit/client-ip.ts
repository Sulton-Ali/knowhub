import type { Request } from 'express';

/**
 * Client IP for rate limiting. Uses Express `req.ip`, which respects `trust proxy`
 * (see `main.ts` — one hop behind Caddy per `docs/07-DEVOPS.md`).
 */
export function getClientIp(req: Pick<Request, 'ip' | 'ips'>): string {
  if (typeof req.ip === 'string' && req.ip.length > 0) {
    return req.ip;
  }
  if (req.ips.length > 0) {
    return req.ips[0] ?? 'unknown';
  }
  return 'unknown';
}
