import { Controller, Get, Query, Req } from '@nestjs/common';
import type { Request } from 'express';

import {
  ErrorCode,
  meStatsResponseSchema,
  mePointsQuerySchema,
  mePointsResponseSchema,
} from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { throwScoringDomainError } from './scoring-domain.error';
import { zodErrorToValidationFields } from './scoring-validation';
import { ScoringService } from './scoring.service';

/**
 * `GET /me/stats` and `GET /me/points` (docs/05-API.md § Scoring and gamification) — both
 * auth-only, both scoped to the caller's own `req.knowHubUserId`. Neither route accepts an
 * id path parameter, so there is no owner-vs-caller distinction to enforce here the way
 * `library.controller.ts`/`assessment` controllers do — the service methods take the
 * authenticated id directly.
 */
@Controller('me')
export class ScoringController {
  constructor(private readonly scoring: ScoringService) {}

  @Auth()
  @Get('stats')
  async stats(@Req() req: Request) {
    const result = await this.scoring.getStats(req.knowHubUserId!);
    return meStatsResponseSchema.parse(result);
  }

  @Auth()
  @Get('points')
  async points(@Req() req: Request, @Query() queryRaw: Record<string, unknown>) {
    const parsed = mePointsQuerySchema.safeParse(queryRaw);
    if (!parsed.success) {
      throwScoringDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const page = await this.scoring.listPoints(req.knowHubUserId!, parsed.data);
    return mePointsResponseSchema.parse(page);
  }
}
