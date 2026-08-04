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

function routePathForKey(req: Request): string {
  if (typeof req.route?.path === 'string') {
    return req.route.path;
  }
  const path = req.path ?? req.url ?? '';
  const q = path.indexOf('?');
  return q === -1 ? path : path.slice(0, q);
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
