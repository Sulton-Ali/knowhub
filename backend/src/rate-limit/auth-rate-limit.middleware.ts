import { Injectable } from '@nestjs/common';
import { InjectThrottlerStorage, type ThrottlerStorage } from '@nestjs/throttler';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Request, Response } from 'express';

import { RATE_LIMIT_AUTH } from './rate-limit.constants';
import { getClientIp } from './client-ip';
import { normalizeEmailForRateLimit } from './rate-limit-request';
import { sendRateLimitedResponse } from './rate-limit-response';

type AuthRateLimitRoute = 'sign-in-email' | 'sign-up-email' | 'forget-password';

function matchAuthRateLimitRoute(pathname: string): AuthRateLimitRoute | undefined {
  if (pathname === '/auth/sign-in/email') {
    return 'sign-in-email';
  }
  if (pathname === '/auth/sign-up/email') {
    return 'sign-up-email';
  }
  if (pathname === '/auth/forget-password' || pathname === '/auth/request-password-reset') {
    return 'forget-password';
  }
  return undefined;
}

function pathnameFromUrl(url: string): string {
  const q = url.indexOf('?');
  return q === -1 ? url : url.slice(0, q);
}

@Injectable()
export class AuthRateLimitMiddleware {
  constructor(@InjectThrottlerStorage() private readonly storage: ThrottlerStorage) {}

  use(req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void): void {
    void this.handle(req, res, next).catch((error) => {
      next(error);
    });
  }

  /** @internal Used by tests to await the async limiter without relying on `next()`. */
  async runRequest(
    req: IncomingMessage,
    res: ServerResponse,
    next: (err?: unknown) => void = () => undefined,
  ): Promise<void> {
    return this.handle(req, res, next);
  }

  private async handle(
    req: IncomingMessage,
    res: ServerResponse,
    next: (err?: unknown) => void,
  ): Promise<void> {
    if (req.method !== 'POST') {
      next();
      return;
    }

    const pathname = pathnameFromUrl(req.url ?? '');
    const route = matchAuthRateLimitRoute(pathname);
    if (!route) {
      next();
      return;
    }

    const expressReq = req as Request;
    const expressRes = res as Response;
    const ip = getClientIp(expressReq);
    const email = normalizeEmailForRateLimit(
      (expressReq.body as { email?: unknown } | undefined)?.email,
    );

    const checks: Array<{
      key: string;
      limit: number;
      ttl: number;
    }> = [];

    if (route === 'sign-up-email') {
      checks.push({
        key: `auth:sign-up:ip:${ip}`,
        limit: RATE_LIMIT_AUTH.signUpPerIp,
        ttl: RATE_LIMIT_AUTH.signUpWindowMs,
      });
    } else {
      checks.push({
        key: `auth:${route}:ip:${ip}`,
        limit: RATE_LIMIT_AUTH.signInOrForgetPerIp,
        ttl: RATE_LIMIT_AUTH.signInWindowMs,
      });
      if (email) {
        checks.push({
          key: `auth:${route}:email:${email}`,
          limit: RATE_LIMIT_AUTH.signInOrForgetPerEmail,
          ttl: RATE_LIMIT_AUTH.signInWindowMs,
        });
      }
    }

    for (const check of checks) {
      const record = await this.storage.increment(
        check.key,
        check.ttl,
        check.limit,
        check.ttl,
        'auth',
      );
      if (record.isBlocked) {
        sendRateLimitedResponse(
          expressRes,
          record.timeToBlockExpire,
          (expressReq as Request & { requestId?: string }).requestId,
        );
        return;
      }
    }

    next();
  }
}

/** @internal for tests */
export { matchAuthRateLimitRoute };
