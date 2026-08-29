import { HttpException, HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  InjectThrottlerOptions,
  InjectThrottlerStorage,
  ThrottlerGuard,
  type ThrottlerLimitDetail,
  type ThrottlerModuleOptions,
  type ThrottlerRequest,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import { ErrorCode } from '@knowhub/contracts';
import type { Request } from 'express';

import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { API_ERROR_MESSAGES } from '../http/api-error-messages';
import { buildRateLimitStorageKey } from './rate-limit-key';
import { resolveDefaultRateLimitTracker, type RateLimitAwareRequest } from './rate-limit-request';

/** Fixed key for the (unreachable in normal operation, but never trusted) case below. */
const UNKNOWN_ROUTE_KEY = '(unknown-route)';

/**
 * `req.route.path` is Express's registered pattern (e.g. `/v1/certificates/verify/:code`)
 * — set on `req` before any Nest guard runs for a matched route, so the fallback below is
 * unreachable for a normally-dispatched request today. It stays defensive rather than
 * dead code removed: do NOT fall back to `req.path`/`req.url` if it is ever hit. On a
 * parameterised route those embed the actual parameter VALUE (e.g. the certificate code),
 * which would turn one shared per-`(throttlerName, tracker)` bucket into one bucket PER
 * PARAMETER VALUE — silent, unlimited enumeration on a public route like `GET
 * /certificates/verify/{code}`. A fixed marker keeps an unknown route in one bucket per
 * `(throttlerName, tracker)`, same as the `default` throttler's key shape already does.
 */
export function routePathForKey(req: Request): string {
  if (typeof req.route?.path === 'string') {
    return req.route.path;
  }
  return UNKNOWN_ROUTE_KEY;
}

@Injectable()
export class KnowHubThrottlerGuard extends ThrottlerGuard {
  constructor(
    @Optional() @Inject(BETTER_AUTH) private readonly auth: KnowHubAuth | undefined,
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storageService: ThrottlerStorage,
    reflector: Reflector,
  ) {
    super(options, storageService, reflector);
  }

  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    return resolveDefaultRateLimitTracker(req as unknown as RateLimitAwareRequest, this.auth);
  }

  protected override generateKey(
    context: ExecutionContext,
    tracker: string,
    throttlerName: string,
  ): string {
    const req = context.switchToHttp().getRequest<Request>();
    return buildRateLimitStorageKey(throttlerName, tracker, routePathForKey(req));
  }

  protected override async throwThrottlingException(
    context: ExecutionContext,
    throttlerLimitDetail: ThrottlerLimitDetail,
  ): Promise<void> {
    const { res } = this.getRequestResponse(context);
    const retryAfterSeconds = Math.max(1, Math.ceil(throttlerLimitDetail.timeToBlockExpire));
    res.setHeader('Retry-After', String(retryAfterSeconds));
    throw new HttpException(
      {
        code: ErrorCode.RATE_LIMITED,
        message: API_ERROR_MESSAGES[ErrorCode.RATE_LIMITED],
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  protected override async handleRequest(requestProps: ThrottlerRequest): Promise<boolean> {
    const { context } = requestProps;
    const req = context.switchToHttp().getRequest<RateLimitAwareRequest>();
    const path = req.path ?? req.url ?? '';
    if (path.startsWith('/auth')) {
      return true;
    }
    return super.handleRequest(requestProps);
  }
}
