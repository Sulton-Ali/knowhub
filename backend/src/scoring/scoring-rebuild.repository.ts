import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';

/**
 * `scoring.rebuild` — the recovery procedure for `user_stats` (docs/04-DATA-MODEL.md § 8:
 * "fully recomputable from `point_events` and `test_attempts`"). Every column this file
 * writes is recomputed from source tables with set-based SQL; neither method loops over
 * users in JavaScript.
 *
 * Owner rulings this file implements (2026-08-28, Phase 6 T3):
 * - `tests_attempted` / `tests_passed` count DISTINCT `test_id`s, so a retake never
 *   inflates them — a student who fails once and passes twice on the SAME test still
 *   counts as 1 attempted / 1 passed (their points still land twice, once per passing
 *   attempt, because `point_events.source_id` is the attempt id — see the ledger's own
 *   award rule).
 * - A `test_attempts` row is graded when `status IN ('submitted', 'expired')` — an
 *   `attempts.sweep`-expired attempt counts identically to a student-submitted one
 *   (docs/04-DATA-MODEL.md § 7, `graded_has_score`). That constraint is a ONE-WAY
 *   implication (`passed = true` implies a graded status; it does not forbid a future
 *   writer from setting `passed = true` on an ungraded row), so both `tests_attempted`
 *   AND `tests_passed` filter on `status IN ('submitted', 'expired')` explicitly here —
 *   they never rely on the constraint alone to keep them from diverging.
 * - `total_points` is a plain `SUM(point_events.points)` — no filtering. A future
 *   `penalty` row is a negative points value in the same ledger, not a special case.
 * - `certificates_count` excludes `revoked_at IS NOT NULL` rows.
 * - `current_streak_days`, `longest_streak_days`, `last_active_date` are OUT of Phase 6
 *   and are deliberately absent from both statements below, so `ON CONFLICT` never touches
 *   them on an existing row, and a freshly inserted row gets the column defaults (`0`,
 *   `0`, `NULL`) — which is what a Phase-6 rebuild is supposed to produce for them.
 */
@Injectable()
export class ScoringRebuildRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  /**
   * Recomputes every user who has AT LEAST ONE row in `point_events`, `test_attempts`,
   * a non-revoked `certificates` row, OR an existing `user_stats` row, and upserts
   * `user_stats` for each of them in one statement. The fourth arm — `user_stats` itself
   * — is what keeps a SHRINKING user from going stale: a user whose only source row
   * disappears (e.g. their one certificate gets revoked) has nothing left in `points`,
   * `attempts` or `certs`, but their existing `user_stats` row still pulls them into
   * `target_users`, so the upsert refreshes them down to genuine zeros instead of leaving
   * a row from before the row disappeared sitting there forever. A user with NO row
   * anywhere — including no existing `user_stats` row — is still left untouched: nothing
   * for a rebuild to recompute for them, and no upsert to create a row from nothing.
   */
  async rebuildAll(): Promise<{ usersUpdated: number }> {
    const result = await this.dbClient.db.execute(sql`
      WITH points AS (
        SELECT user_id, COALESCE(SUM(points), 0)::int AS total_points
        FROM point_events
        GROUP BY user_id
      ),
      attempts AS (
        SELECT
          user_id,
          COUNT(DISTINCT test_id) FILTER (WHERE status IN ('submitted', 'expired'))::int
            AS tests_attempted,
          COUNT(DISTINCT test_id)
            FILTER (WHERE status IN ('submitted', 'expired') AND passed = true)::int
            AS tests_passed
        FROM test_attempts
        GROUP BY user_id
      ),
      certs AS (
        SELECT user_id, COUNT(*)::int AS certificates_count
        FROM certificates
        WHERE revoked_at IS NULL
        GROUP BY user_id
      ),
      target_users AS (
        SELECT user_id FROM points
        UNION
        SELECT user_id FROM attempts
        UNION
        SELECT user_id FROM certs
        UNION
        SELECT user_id FROM user_stats
      )
      INSERT INTO user_stats (
        user_id, total_points, tests_attempted, tests_passed, certificates_count, updated_at
      )
      SELECT
        tu.user_id,
        COALESCE(p.total_points, 0),
        COALESCE(a.tests_attempted, 0),
        COALESCE(a.tests_passed, 0),
        COALESCE(c.certificates_count, 0),
        now()
      FROM target_users tu
      LEFT JOIN points p ON p.user_id = tu.user_id
      LEFT JOIN attempts a ON a.user_id = tu.user_id
      LEFT JOIN certs c ON c.user_id = tu.user_id
      ORDER BY tu.user_id
      -- No updated_at staleness guard (e.g. 'WHERE user_stats.updated_at < EXCLUDED.updated_at')
      -- on purpose (owner ruling, 2026-08-29). This statement takes ONE consistent snapshot of
      -- all three source tables (a single statement sees one MVCC snapshot). The lost-update
      -- window is between that snapshot and this statement's write: a concurrent per-user
      -- rebuildForUser call can land in that window and get clobbered by this statement's
      -- older snapshot. A guard would close that window, but it would ALSO stop this very
      -- statement from correcting a row that is wrong-but-newer for any other reason, and the
      -- nightly full rebuild (ScoringRebuildSchedulerService) already repairs the lost-update
      -- window itself within 24h. Accepting the small window keeps the rebuild simple and
      -- self-healing instead of half-guarded.
      ON CONFLICT (user_id) DO UPDATE SET
        total_points = EXCLUDED.total_points,
        tests_attempted = EXCLUDED.tests_attempted,
        tests_passed = EXCLUDED.tests_passed,
        certificates_count = EXCLUDED.certificates_count,
        updated_at = EXCLUDED.updated_at
    `);
    return { usersUpdated: result.rowCount ?? 0 };
  }

  /**
   * The per-user rebuild path (`{ userId }` job payload) — a later task enqueues this
   * after grading. Unlike `rebuildAll`, this ALWAYS upserts the given user, even one with
   * no row in any source table, so a stats row a caller believes is stale gets reset to
   * genuine zeros rather than left alone.
   */
  async rebuildForUser(userId: string): Promise<void> {
    await this.dbClient.db.execute(sql`
      WITH points AS (
        SELECT COALESCE(SUM(points), 0)::int AS total_points
        FROM point_events
        WHERE user_id = ${userId}::text
      ),
      attempts AS (
        SELECT
          COUNT(DISTINCT test_id) FILTER (WHERE status IN ('submitted', 'expired'))::int
            AS tests_attempted,
          COUNT(DISTINCT test_id)
            FILTER (WHERE status IN ('submitted', 'expired') AND passed = true)::int
            AS tests_passed
        FROM test_attempts
        WHERE user_id = ${userId}::text
      ),
      certs AS (
        SELECT COUNT(*)::int AS certificates_count
        FROM certificates
        WHERE user_id = ${userId}::text AND revoked_at IS NULL
      )
      INSERT INTO user_stats (
        user_id, total_points, tests_attempted, tests_passed, certificates_count, updated_at
      )
      VALUES (
        ${userId}::text,
        (SELECT total_points FROM points),
        (SELECT tests_attempted FROM attempts),
        (SELECT tests_passed FROM attempts),
        (SELECT certificates_count FROM certs),
        now()
      )
      ON CONFLICT (user_id) DO UPDATE SET
        total_points = EXCLUDED.total_points,
        tests_attempted = EXCLUDED.tests_attempted,
        tests_passed = EXCLUDED.tests_passed,
        certificates_count = EXCLUDED.certificates_count,
        updated_at = EXCLUDED.updated_at
    `);
  }
}
