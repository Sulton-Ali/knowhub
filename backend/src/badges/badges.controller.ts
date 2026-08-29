import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import type { Request } from 'express';

import { ErrorCode, awardBadgeRequestSchema, awardBadgeResponseSchema } from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { Audited } from '../audit/decorators/audited.decorator';
import { throwBadgesDomainError } from './badges-domain.error';
import { zodErrorToValidationFields } from './badges-validation';
import { BadgesService } from './badges.service';

/**
 * `POST /badges/{id}/award` (docs/05-API.md § Scoring and gamification, owner ruling
 * 2026-08-28). Auth: verified teacher. All the award logic — kind check, existence
 * checks, idempotency, the transaction — lives in `BadgesService.awardBadgeManually`;
 * this controller only validates the request and maps the result onto the contract.
 */
@Controller('badges')
export class BadgesController {
  constructor(private readonly badges: BadgesService) {}

  @Auth('teacher')
  @Audited({ action: 'badge.award', targetType: 'badge', targetIdParam: 'id' })
  @Post(':id/award')
  @HttpCode(200)
  async award(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) badgeId: string,
    @Body() body: unknown,
  ) {
    const parsed = awardBadgeRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwBadgesDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const result = await this.badges.awardBadgeManually(
      badgeId,
      parsed.data.userId,
      req.knowHubUserId!,
      parsed.data.reason,
      req.locale,
    );
    return awardBadgeResponseSchema.parse(result);
  }
}
