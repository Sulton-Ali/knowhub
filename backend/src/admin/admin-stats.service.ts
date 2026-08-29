import { Injectable } from '@nestjs/common';

import { adminStatsResponseSchema, type AdminStatsResponse } from '@knowhub/contracts';

import { AdminStatsRepository } from './admin-stats.repository';

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * `GET /admin/stats` (docs/05-API.md § Moderation (admin panel), moderator). Every field
 * is computed at request time — no `admin_stats`-shaped table exists (`AGENTS.md` hard
 * rule 7). `passRatePercent` is `null`, not `0`, on a zero denominator — the same rule
 * `TestAnalyticsService.getAnalytics` already uses for the identical division-by-zero
 * case.
 */
@Injectable()
export class AdminStatsService {
  constructor(private readonly repository: AdminStatsRepository) {}

  async getStats(): Promise<AdminStatsResponse> {
    const [users, content, attempts, moderationQueueDepth] = await Promise.all([
      this.repository.countUsers(),
      this.repository.countContent(),
      this.repository.countAttempts(),
      this.repository.countModerationQueueDepth(),
    ]);

    return adminStatsResponseSchema.parse({
      users,
      content,
      attempts: {
        graded: attempts.graded,
        passed: attempts.passed,
        passRatePercent:
          attempts.graded === 0 ? null : round2((attempts.passed / attempts.graded) * 100),
      },
      moderationQueueDepth,
      computedAt: new Date().toISOString(),
    });
  }
}
