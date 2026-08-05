import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCode } from '@knowhub/contracts';
import type { Request } from 'express';

import { BETTER_AUTH } from '../auth.constants';
import type { KnowHubAuth } from '../create-better-auth';
import { AUTH_ROLES_KEY, type AuthRoleRequirement } from '../decorators/auth.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { VERIFIED_EMAIL_KEY } from '../decorators/verified-email.decorator';
import { API_ERROR_MESSAGES } from '../../http/api-error-messages';
import { AuthzService } from './authz.service';
import { expressHeadersToFetchHeaders } from './express-headers';

@Injectable()
export class KnowHubAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(BETTER_AUTH) private readonly auth: KnowHubAuth,
    private readonly authz: AuthzService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const req = context.switchToHttp().getRequest<Request>();
    const session = await this.auth.api.getSession({
      headers: expressHeadersToFetchHeaders(req.headers),
    });

    const userId = session?.user?.id;
    if (typeof userId === 'string' && userId.length > 0) {
      req.knowHubUserId = userId;
    }

    if (isPublic) {
      return true;
    }

    if (!userId) {
      throw new HttpException(
        {
          code: ErrorCode.UNAUTHENTICATED,
          message: API_ERROR_MESSAGES[ErrorCode.UNAUTHENTICATED],
        },
        HttpStatus.UNAUTHORIZED,
      );
    }

    const requiresVerifiedEmail = this.reflector.getAllAndOverride<boolean>(VERIFIED_EMAIL_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (requiresVerifiedEmail && session?.user?.emailVerified !== true) {
      throw new HttpException(
        {
          code: ErrorCode.EMAIL_NOT_VERIFIED,
          message: API_ERROR_MESSAGES[ErrorCode.EMAIL_NOT_VERIFIED],
        },
        HttpStatus.FORBIDDEN,
      );
    }

    const requiredRoles = this.reflector.getAllAndOverride<AuthRoleRequirement[] | undefined>(
      AUTH_ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    for (const role of requiredRoles) {
      const allowed = await this.authz.satisfiesRoleRequirement(userId, role);
      if (!allowed) {
        const code = role === 'teacher' ? ErrorCode.TEACHER_NOT_VERIFIED : ErrorCode.ACCESS_DENIED;
        throw new HttpException(
          {
            code,
            message: API_ERROR_MESSAGES[code],
          },
          HttpStatus.FORBIDDEN,
        );
      }
    }

    return true;
  }
}
