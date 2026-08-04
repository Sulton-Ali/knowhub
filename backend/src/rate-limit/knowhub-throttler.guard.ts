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

import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { API_ERROR_MESSAGES } from '../http/api-error-messages';
import { resolveDefaultRateLimitTracker, type RateLimitAwareRequest } from './rate-limit-request';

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
    void context;
    return `${throttlerName}:${tracker}`;
  }

  protected override async throwThrottlingException(
    context: ExecutionContext,
    throttlerLimitDetail: ThrottlerLimitDetail,
  ): Promise<void> {
    void context;
    void throttlerLimitDetail;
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
