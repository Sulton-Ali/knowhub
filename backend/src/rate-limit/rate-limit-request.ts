import type { Request } from 'express';

import type { KnowHubAuth } from '../auth/create-better-auth';
import { getClientIp } from './client-ip';

/**
 * Set by `@Auth()` guards (Phase 1 T7). When present, rate limits use per-user keys.
 */
export type RateLimitAwareRequest = Request & {
  knowHubUserId?: string;
};

function expressHeadersToFetchHeaders(headers: Request['headers']): Headers {
  const out = new Headers();
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const part of value) {
        out.append(key, part);
      }
    } else {
      out.set(key, value);
    }
  }
  return out;
}

/**
 * Resolves the authenticated user id for rate-limit keying.
 *
 * Order: `req.knowHubUserId` (T7 guards) → better-auth session cookie/header → none.
 */
export async function resolveAuthenticatedUserId(
  req: RateLimitAwareRequest,
  auth: KnowHubAuth | undefined,
): Promise<string | undefined> {
  if (typeof req.knowHubUserId === 'string' && req.knowHubUserId.length > 0) {
    return req.knowHubUserId;
  }
  if (!auth) {
    return undefined;
  }
  try {
    const session = await auth.api.getSession({
      headers: expressHeadersToFetchHeaders(req.headers),
    });
    const userId = session?.user?.id;
    return typeof userId === 'string' && userId.length > 0 ? userId : undefined;
  } catch {
    return undefined;
  }
}

export async function resolveDefaultRateLimitTracker(
  req: RateLimitAwareRequest,
  auth: KnowHubAuth | undefined,
): Promise<string> {
  const userId = await resolveAuthenticatedUserId(req, auth);
  if (userId) {
    return `user:${userId}`;
  }
  return resolveIpRateLimitTracker(req);
}

/** Per `docs/05-API.md` — certificate verify and similar buckets key by IP only. */
export function resolveIpRateLimitTracker(req: Pick<RateLimitAwareRequest, 'ip' | 'ips'>): string {
  return `ip:${getClientIp(req)}`;
}

export function normalizeEmailForRateLimit(email: unknown): string | undefined {
  if (typeof email !== 'string') {
    return undefined;
  }
  const trimmed = email.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : undefined;
}
