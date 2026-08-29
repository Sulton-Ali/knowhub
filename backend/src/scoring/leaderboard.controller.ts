import { Controller, Get, Query } from '@nestjs/common';

import { ErrorCode, leaderboardQuerySchema, leaderboardResponseSchema } from '@knowhub/contracts';

import { Public } from '../auth/decorators/public.decorator';
import { throwScoringDomainError } from './scoring-domain.error';
import { zodErrorToValidationFields } from './scoring-validation';
import { LeaderboardService } from './leaderboard.service';

/**
 * `GET /leaderboard` (docs/05-API.md § Scoring and gamification) — public, no auth.
 * `scope=category`/`teacher` without `scopeId` fails the discriminated-union query
 * schema and is reported as `400 VALIDATION_FAILED`, the same shape every other query
 * validation failure in this module uses.
 */
@Public()
@Controller('leaderboard')
export class LeaderboardController {
  constructor(private readonly leaderboard: LeaderboardService) {}

  @Get()
  async list(@Query() queryRaw: Record<string, unknown>) {
    const parsed = leaderboardQuerySchema.safeParse(queryRaw);
    if (!parsed.success) {
      throwScoringDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const page = await this.leaderboard.listEntries(parsed.data);
    return leaderboardResponseSchema.parse(page);
  }
}
