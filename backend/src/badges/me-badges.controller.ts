import { Controller, Get, Query, Req } from '@nestjs/common';
import type { Request } from 'express';

import { ErrorCode, meBadgesQuerySchema, meBadgesResponseSchema } from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { throwBadgesDomainError } from './badges-domain.error';
import { zodErrorToValidationFields } from './badges-validation';
import { BadgesService } from './badges.service';

/**
 * `GET /me/badges` (docs/05-API.md § Scoring and gamification). Own controller, own
 * `me/badges` prefix — NOT `users/me` (`UsersAccountController`'s prefix, a distinct
 * namespace for account-only actions; the doc's `/me/*` routes, this one included, live
 * at the top level).
 */
@Controller('me/badges')
export class MeBadgesController {
  constructor(private readonly badges: BadgesService) {}

  @Auth()
  @Get()
  async list(@Req() req: Request, @Query() queryRaw: Record<string, unknown>) {
    const parsed = meBadgesQuerySchema.safeParse(queryRaw);
    if (!parsed.success) {
      throwBadgesDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const page = await this.badges.listMyBadges(req.knowHubUserId!, parsed.data, req.locale);
    return meBadgesResponseSchema.parse(page);
  }
}
