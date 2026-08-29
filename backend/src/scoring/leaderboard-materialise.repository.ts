import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { LEADERBOARD_MATERIALISE_ADVISORY_LOCK_KEY } from './leaderboard.constants';

/**
 * `leaderboard.materialise` — the recovery/refresh procedure for `leaderboard_entries`
 * (docs/04-DATA-MODEL.md § 8: "fully recomputable... a scheduled job does exactly that").
 * One set-based statement recomputes every `(scope, scope_id, period)` partition; nothing
 * here loops over users, categories or teachers in JavaScript.
 *
 * Owner rulings this file implements (2026-08-29, Phase 6 T4 — see docs/05-API.md §
 * Scoring and gamification and docs/04-DATA-MODEL.md § 8 for the normative text):
 * - Periods are CALENDAR periods, computed in UTC regardless of server timezone.
 *   `monthly`/`weekly` boundaries are derived from `asOf` (the caller's reference
 *   instant — production passes `new Date()`, tests pass a fixed value so a boundary
 *   test never depends on the real wall clock) via
 *   `date_trunc(unit, asOf AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`: the first `AT TIME
 *   ZONE 'UTC'` converts the `timestamptz` into a naive UTC wall-clock `timestamp`,
 *   `date_trunc` truncates that (Postgres's own `date_trunc('week', …)` is ISO
 *   Monday-based), and the second `AT TIME ZONE 'UTC'` converts the truncated naive
 *   value back into a `timestamptz` — the standard idiom for a session-timezone-proof
 *   UTC truncation. `all_time` has no lower bound (`period_start IS NULL`).
 * - `global` scope sums EVERY `point_events` row for a user in the period — any
 *   `source_type`, a plain signed `SUM` (badges, manual grants, and negative `penalty`
 *   rows all included).
 * - `category`/`teacher` scope sum ONLY `source_type = 'test_attempt'` rows, joined
 *   `point_events.source_id -> test_attempts.id -> tests.category_id`/`tests.author_id`.
 *   Both columns are `NOT NULL` on `tests`, so a `category`/`teacher` row can never carry
 *   a NULL `scope_id` — there is no phantom-row case to guard against here.
 * - `tests.author_id` (a teacher's `auth_user.id`) is column type `text`, but
 *   `leaderboard_entries.scope_id` is `uuid` — an explicit `::uuid` cast on `author_id` is
 *   required for the `teacher` branch to type-check against the `category` branch's
 *   already-`uuid` `category_id` in the `UNION ALL` below. This is safe, not a silent
 *   reinterpretation: `create-better-auth.ts` configures `generateId: () => randomUUID()`,
 *   so every `auth_user.id` in this codebase IS a UUID string, just stored in a `text`
 *   column because better-auth owns that table's DDL (ADR-003) and this module cannot
 *   change it.
 * - `rank` is `RANK()` over `points DESC` per partition — ties share a rank.
 * - A user appears in a partition only if they have at least one qualifying row in it
 *   (an INNER JOIN against `point_events`, never a LEFT JOIN that could manufacture a
 *   zero-point row).
 * - The whole table is swapped — `DELETE` then `INSERT` in one transaction — rather than
 *   upserted row by row, so a user whose qualifying events age out of a period (e.g. a
 *   `weekly` partition rolling over) disappears from it on the next run instead of a
 *   stale row surviving forever. Re-running this against unchanged source data reproduces
 *   the same rows (idempotent).
 */
@Injectable()
export class LeaderboardMaterialiseRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  /** Recomputes and swaps every `(scope, scope_id, period)` partition, all in one
   * transaction so a reader never observes a half-swapped table. `asOf` is the reference
   * instant `monthly`/`weekly` boundaries are computed from — production callers pass
   * `new Date()`; tests pass a fixed instant to keep boundary assertions deterministic. */
  async materialise(asOf: Date): Promise<{ rowsWritten: number }> {
    return this.dbClient.db.transaction(async (tx) => {
      // Overlap guard (2026-08-29 review, MINOR-3, see the constant's own doc comment):
      // two overlapping `materialise` transactions now SERIALIZE on this lock instead of
      // racing the DELETE+INSERT swap below and one of them aborting on
      // `leaderboard_entry_unique`.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(${LEADERBOARD_MATERIALISE_ADVISORY_LOCK_KEY})`,
      );

      await tx.execute(sql`DELETE FROM leaderboard_entries`);

      const result = await tx.execute(sql`
        INSERT INTO leaderboard_entries (scope, scope_id, period, user_id, rank, points, computed_at)
        WITH periods AS (
          SELECT 'all_time'::text AS period, NULL::timestamptz AS period_start
          UNION ALL
          SELECT 'monthly'::text,
            date_trunc('month', ${asOf}::timestamptz AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
          UNION ALL
          SELECT 'weekly'::text,
            date_trunc('week', ${asOf}::timestamptz AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
        ),
        global_totals AS (
          SELECT p.period, pe.user_id, SUM(pe.points)::int AS points
          FROM periods p
          JOIN point_events pe
            ON p.period_start IS NULL OR pe.created_at >= p.period_start
          GROUP BY p.period, pe.user_id
        ),
        test_attempt_events AS (
          -- Pre-filters to source_type = 'test_attempt' once, shared by both scoped CTEs
          -- below, rather than repeating the join+filter twice.
          SELECT p.period, pe.user_id, pe.points, t.category_id, t.author_id
          FROM periods p
          JOIN point_events pe
            ON pe.source_type = 'test_attempt'
           AND (p.period_start IS NULL OR pe.created_at >= p.period_start)
          JOIN test_attempts ta ON ta.id = pe.source_id
          JOIN tests t ON t.id = ta.test_id
        ),
        category_totals AS (
          SELECT period, category_id AS scope_id, user_id, SUM(points)::int AS points
          FROM test_attempt_events
          GROUP BY period, category_id, user_id
        ),
        teacher_totals AS (
          SELECT period, author_id::uuid AS scope_id, user_id, SUM(points)::int AS points
          FROM test_attempt_events
          GROUP BY period, author_id, user_id
        ),
        ranked AS (
          SELECT
            'global'::text AS scope,
            NULL::uuid AS scope_id,
            period,
            user_id,
            points,
            RANK() OVER (PARTITION BY period ORDER BY points DESC) AS rank
          FROM global_totals
          UNION ALL
          SELECT
            'category'::text AS scope,
            scope_id,
            period,
            user_id,
            points,
            RANK() OVER (PARTITION BY scope_id, period ORDER BY points DESC) AS rank
          FROM category_totals
          UNION ALL
          SELECT
            'teacher'::text AS scope,
            scope_id,
            period,
            user_id,
            points,
            RANK() OVER (PARTITION BY scope_id, period ORDER BY points DESC) AS rank
          FROM teacher_totals
        )
        SELECT scope, scope_id, period, user_id, rank, points, now()
        FROM ranked
      `);

      return { rowsWritten: result.rowCount ?? 0 };
    });
  }
}
