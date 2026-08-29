import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull, lt, or } from 'drizzle-orm';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { leaderboard_entries, point_events, user_stats } from '../db/schema/scoring.schema';

/**
 * Read-only repository behind `GET /me/stats` and `GET /me/points` (docs/05-API.md §
 * Scoring and gamification). `user_stats` and `point_events` are both written elsewhere —
 * `user_stats` only by `ScoringRebuildRepository` (`scoring.rebuild`), `point_events` only
 * by grading (docs/04-DATA-MODEL.md § 7, "The `point_events` award") — this file never
 * writes either.
 */

export type UserStatsRow = typeof user_stats.$inferSelect;
export type PointEventRow = typeof point_events.$inferSelect;

export type ListPointEventsParams = {
  userId: string;
  /** Row count to fetch — callers pass `limit + 1` to detect `hasMore`, same convention
   * as `LibraryRepository.listPublishedPublic`. */
  limit: number;
  after?: { createdAt: Date; id: string };
};

@Injectable()
export class ScoringRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  /** `undefined` when the caller has no `user_stats` row yet — a fresh user, not an error.
   * `ScoringService` maps that to an all-zero response rather than a 404. */
  async findStats(userId: string): Promise<UserStatsRow | undefined> {
    const [row] = await this.dbClient.db
      .select()
      .from(user_stats)
      .where(eq(user_stats.userId, userId));
    return row;
  }

  /** The caller's OWN rank in the GLOBAL / `all_time` `leaderboard_entries` partition
   * (docs/05-API.md § Scoring and gamification) — an exact match on
   * `leaderboard_entry_unique`'s columns (`scope`, `scope_id`, `period`, `user_id`), so
   * this is a single indexed row lookup, not a scan. `undefined` when the caller has no
   * row there yet — `ScoringService` maps that to `null` on the response, never a 404.
   * Unlike `LeaderboardReadRepository.listEntries`, this applies no `user_profiles.status`
   * filter: a caller reading their own rank sees their own materialised value as-is. */
  async findGlobalRank(userId: string): Promise<number | undefined> {
    const [row] = await this.dbClient.db
      .select({ rank: leaderboard_entries.rank })
      .from(leaderboard_entries)
      .where(
        and(
          eq(leaderboard_entries.scope, 'global'),
          isNull(leaderboard_entries.scopeId),
          eq(leaderboard_entries.period, 'all_time'),
          eq(leaderboard_entries.userId, userId),
        ),
      );
    return row?.rank;
  }

  /** The caller's OWN ledger only — `userId` is always the authenticated caller's id, never
   * a request parameter, so this method structurally cannot return another user's rows. */
  async listPointEvents(params: ListPointEventsParams): Promise<PointEventRow[]> {
    const whereParts = [eq(point_events.userId, params.userId)];

    if (params.after !== undefined) {
      const cursorFilter = or(
        lt(point_events.createdAt, params.after.createdAt),
        and(
          eq(point_events.createdAt, params.after.createdAt),
          lt(point_events.id, params.after.id),
        ),
      );
      if (cursorFilter !== undefined) {
        whereParts.push(cursorFilter);
      }
    }

    return this.dbClient.db
      .select()
      .from(point_events)
      .where(and(...whereParts))
      .orderBy(desc(point_events.createdAt), desc(point_events.id))
      .limit(params.limit);
  }
}
