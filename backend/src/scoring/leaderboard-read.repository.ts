import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, isNull, or } from 'drizzle-orm';

import type { LeaderboardPeriod, LeaderboardScope } from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { auth_user } from '../db/schema/auth.schema';
import { leaderboard_entries } from '../db/schema/scoring.schema';

export type LeaderboardEntryRow = {
  userId: string;
  displayName: string;
  rank: number;
  points: number;
  computedAt: Date;
};

export type ListLeaderboardParams = {
  scope: LeaderboardScope;
  /** `undefined` for `scope: 'global'` — matches `leaderboard_entries.scope_id IS NULL`. */
  scopeId?: string;
  period: LeaderboardPeriod;
  /** Row count to fetch — callers pass `limit + 1` to detect `hasMore`, same convention
   * as `ScoringRepository.listPointEvents`. */
  limit: number;
  after?: { rank: number; userId: string };
};

/**
 * Read-only repository behind `GET /leaderboard` (docs/05-API.md § Scoring and
 * gamification). Reads the `leaderboard_entries` cache the `leaderboard.materialise` job
 * writes (`LeaderboardMaterialiseRepository`) — this file never writes to it.
 *
 * `displayName` is hydrated with an INNER join to `auth_user`, not a LEFT join:
 * `leaderboard_entries.user_id` references `auth_user(id) ON DELETE CASCADE`
 * (docs/04-DATA-MODEL.md § 8), so a leaderboard row can never outlive its user and the
 * join can never miss.
 */
@Injectable()
export class LeaderboardReadRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  async listEntries(params: ListLeaderboardParams): Promise<LeaderboardEntryRow[]> {
    const whereParts = [
      eq(leaderboard_entries.scope, params.scope),
      eq(leaderboard_entries.period, params.period),
      params.scopeId === undefined
        ? isNull(leaderboard_entries.scopeId)
        : eq(leaderboard_entries.scopeId, params.scopeId),
    ];

    if (params.after !== undefined) {
      const cursorFilter = or(
        gt(leaderboard_entries.rank, params.after.rank),
        and(
          eq(leaderboard_entries.rank, params.after.rank),
          gt(leaderboard_entries.userId, params.after.userId),
        ),
      );
      if (cursorFilter !== undefined) {
        whereParts.push(cursorFilter);
      }
    }

    const rows = await this.dbClient.db
      .select({
        userId: leaderboard_entries.userId,
        displayName: auth_user.name,
        rank: leaderboard_entries.rank,
        points: leaderboard_entries.points,
        computedAt: leaderboard_entries.computedAt,
      })
      .from(leaderboard_entries)
      .innerJoin(auth_user, eq(auth_user.id, leaderboard_entries.userId))
      .where(and(...whereParts))
      .orderBy(asc(leaderboard_entries.rank), asc(leaderboard_entries.userId))
      .limit(params.limit);

    return rows;
  }
}
