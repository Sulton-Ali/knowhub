import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, inArray, lt, or, sql, type SQL } from 'drizzle-orm';

import { ErrorCode } from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { auth_user } from '../db/schema/auth.schema';
import { badges, badge_translations, user_badges } from '../db/schema/badges.schema';
import { tests } from '../db/schema/assessment.schema';
import { test_attempts } from '../db/schema/attempts.schema';
import { point_events } from '../db/schema/scoring.schema';
import type { DbExecutor } from '../audit/audit.repository';
import { throwBadgesDomainError } from './badges-domain.error';

export type BadgeRow = typeof badges.$inferSelect;
export type BadgeTranslationRow = typeof badge_translations.$inferSelect;
export type UserBadgeRow = typeof user_badges.$inferSelect;

export type UserBadgeJoinRow = {
  id: string;
  badgeId: string;
  slug: string;
  kind: BadgeRow['kind'];
  iconMediaId: string | null;
  pointsReward: number;
  awardedBy: string | null;
  reason: string | null;
  awardedAt: Date;
};

export type ListUserBadgesCursor = { awardedAt: Date; id: string };

/** `GET /admin/badges`'s cursor — see `listAdminBadges` below for why `slug` alone. */
export type ListAdminBadgesCursor = { slug: string };

export type AwardBadgeInput = {
  userId: string;
  badgeId: string;
  awardedBy: string | null;
  reason: string | null;
};

export type AwardBadgeResult = {
  row: UserBadgeRow;
  /** `false` means `user_badges (user_id, badge_id)` already held a row — no-op. */
  inserted: boolean;
};

/** `POST /admin/badges` insert input — see `badges-admin.controller.ts`. */
export type InsertBadgeInput = {
  slug: string;
  kind: BadgeRow['kind'];
  iconMediaId: string | null;
  rule: unknown;
  pointsReward: number;
  isActive: boolean;
};

/** `PATCH /admin/badges/{id}` — only the fields the caller sent are present. */
export type UpdateBadgePatch = {
  slug?: string;
  kind?: BadgeRow['kind'];
  iconMediaId?: string | null;
  rule?: unknown;
  pointsReward?: number;
  isActive?: boolean;
};

export type UpsertBadgeTranslationInput = {
  badgeId: string;
  locale: BadgeTranslationRow['locale'];
  name: string;
  description: string;
};

/**
 * The `badges` sub-domain's only DB access (docs/04-DATA-MODEL.md § 8). Holds no answer
 * secrecy column and names none of `scripts/guards.sh`'s `protected_table_pattern` tables
 * — nothing here needs an allow-list entry.
 *
 * Evaluation reads (`countDistinctPassedTests`, `sumTotalPoints`,
 * `countDistinctPassedTestsInCategory`, `hasPerfectScoreAttempt`) read `test_attempts` and
 * `point_events` directly — SOURCE tables, never `user_stats` (AGENTS.md hard rule 7's
 * "never store a computed percentage/total as truth" corollary: `user_stats` is a cache
 * that may lag, docs/04-DATA-MODEL.md § 8).
 */
@Injectable()
export class BadgesRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  async findBadgeById(
    badgeId: string,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<BadgeRow | undefined> {
    const rows = await executor.select().from(badges).where(eq(badges.id, badgeId)).limit(1);
    return rows[0];
  }

  /** `kind='automatic' AND is_active` — the evaluator's whole candidate set. `ORDER BY
   * slug` makes the candidate order deterministic: the fixpoint loop in
   * `BadgesEvaluationService.evaluateBadgesForUser` re-passes over this same set, and a
   * stable order keeps that loop's behaviour independent of Postgres's physical row
   * order (owner ruling, 2026-08-29). */
  async listActiveAutomaticBadges(executor: DbExecutor = this.dbClient.db): Promise<BadgeRow[]> {
    return executor
      .select()
      .from(badges)
      .where(and(eq(badges.kind, 'automatic'), eq(badges.isActive, true)))
      .orderBy(badges.slug);
  }

  /** The set of `badge_id`s this user already holds. Used to skip already-held
   * candidates before opening a transaction — a perf floor for the grading path, which
   * will call `evaluateBadgesForUser` after every graded attempt. */
  async listHeldBadgeIds(
    userId: string,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<Set<string>> {
    const rows = await executor
      .select({ badgeId: user_badges.badgeId })
      .from(user_badges)
      .where(eq(user_badges.userId, userId));
    return new Set(rows.map((row) => row.badgeId));
  }

  async listTranslationsForBadgeIds(
    badgeIds: string[],
    executor: DbExecutor = this.dbClient.db,
  ): Promise<BadgeTranslationRow[]> {
    if (badgeIds.length === 0) {
      return [];
    }
    return executor
      .select()
      .from(badge_translations)
      .where(inArray(badge_translations.badgeId, badgeIds));
  }

  /** Read-only existence check on better-auth's own table (AGENTS.md hard rule 1 forbids
   * writing `auth_user`, not reading it). */
  async userExists(userId: string, executor: DbExecutor = this.dbClient.db): Promise<boolean> {
    const rows = await executor
      .select({ id: auth_user.id })
      .from(auth_user)
      .where(eq(auth_user.id, userId))
      .limit(1);
    return rows.length > 0;
  }

  /** DISTINCT `test_id` with at least one `passed = true` attempt — a retake of an
   * already-passed test does not advance this count (owner ruling, 2026-08-28). A
   * `test_attempts` row is graded when `status IN ('submitted', 'expired')`
   * (`docs/04-DATA-MODEL.md` § 7, `graded_has_score`) — that constraint is a ONE-WAY
   * implication (a graded status implies `scorePercent`/`passed` are non-null; it does
   * NOT forbid a future writer from setting `passed = true` on an ungraded row), so this
   * filters on `status IN ('submitted', 'expired')` explicitly rather than relying on the
   * constraint alone. Must define "passed" identically to
   * `ScoringRebuildRepository.rebuildAll`/`rebuildForUser` — the two modules read the
   * same source rows and must never diverge on what counts. */
  async countDistinctPassedTests(
    userId: string,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<number> {
    const [row] = await executor
      .select({ count: sql<number>`count(distinct ${test_attempts.testId})::int` })
      .from(test_attempts)
      .where(
        and(
          eq(test_attempts.userId, userId),
          eq(test_attempts.passed, true),
          inArray(test_attempts.status, ['submitted', 'expired']),
        ),
      );
    return row?.count ?? 0;
  }

  /** Same as `countDistinctPassedTests`, scoped to tests in one category (the
   * `tests_passed_in_category` rule) — same `status IN ('submitted', 'expired')` filter
   * and the same reason for it. */
  async countDistinctPassedTestsInCategory(
    userId: string,
    categoryId: string,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<number> {
    const [row] = await executor
      .select({ count: sql<number>`count(distinct ${test_attempts.testId})::int` })
      .from(test_attempts)
      .innerJoin(tests, eq(tests.id, test_attempts.testId))
      .where(
        and(
          eq(test_attempts.userId, userId),
          eq(test_attempts.passed, true),
          inArray(test_attempts.status, ['submitted', 'expired']),
          eq(tests.categoryId, categoryId),
        ),
      );
    return row?.count ?? 0;
  }

  /** Sum of the `point_events` ledger — the `total_points` rule's source, never the
   * `user_stats.total_points` cache. */
  async sumTotalPoints(userId: string, executor: DbExecutor = this.dbClient.db): Promise<number> {
    const [row] = await executor
      .select({ total: sql<number>`coalesce(sum(${point_events.points}), 0)::int` })
      .from(point_events)
      .where(eq(point_events.userId, userId));
    return row?.total ?? 0;
  }

  /** Any attempt with `score_percent = 100`. `graded_has_score` is a ONE-WAY implication
   * (a graded status implies `scorePercent` is non-null; it does NOT forbid a future
   * writer from setting `scorePercent` on an ungraded row), so this filters on
   * `status IN ('submitted', 'expired')` explicitly rather than relying on the constraint
   * alone — same reasoning as `countDistinctPassedTests`, and the same predicate
   * `ScoringRebuildRepository` uses for "graded". */
  async hasPerfectScoreAttempt(
    userId: string,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<boolean> {
    const rows = await executor
      .select({ one: sql`1` })
      .from(test_attempts)
      .where(
        and(
          eq(test_attempts.userId, userId),
          sql`${test_attempts.scorePercent} = 100`,
          inArray(test_attempts.status, ['submitted', 'expired']),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  /**
   * `INSERT ... ON CONFLICT (user_id, badge_id) DO NOTHING` (design constraint,
   * docs/04-DATA-MODEL.md § 8 — `user_badges` is `UNIQUE (user_id, badge_id)`), then reads
   * the existing row back on a conflict so the caller always has a row to report, exactly
   * like `AttemptsGradingWriteRepository.awardPoints` does for `point_events`. Returns the
   * raw `user_badges` row only — the caller already holds the `badges` row it selected
   * this award from (or looked up for the manual-award endpoint) and composes any
   * badge-level fields itself, so this method does not re-read `badges` at all.
   *
   * `executor` has NO default — this always runs as half of an award transaction (the
   * other half is `awardBadgePoints`), never on its own connection. Passing `this.dbClient.db`
   * here would award the badge and the points on two different, non-atomic writes.
   */
  async awardBadge(executor: DbExecutor, input: AwardBadgeInput): Promise<AwardBadgeResult> {
    const insertedRows = await executor
      .insert(user_badges)
      .values({
        userId: input.userId,
        badgeId: input.badgeId,
        awardedBy: input.awardedBy,
        reason: input.reason,
      })
      .onConflictDoNothing({ target: [user_badges.userId, user_badges.badgeId] })
      .returning();

    const insertedRow = insertedRows[0];
    if (insertedRow) {
      return { row: insertedRow, inserted: true };
    }

    const existingRows = await executor
      .select()
      .from(user_badges)
      .where(and(eq(user_badges.userId, input.userId), eq(user_badges.badgeId, input.badgeId)))
      .limit(1);
    const existingRow = existingRows[0];
    if (!existingRow) {
      // Only reachable at READ COMMITTED (Postgres's default, and this repo's isolation
      // level) if a concurrent transaction deleted the row and committed between the
      // failed INSERT and this SELECT — a caller bug (or a bug in this method), not a
      // client condition.
      throw new Error(
        `awardBadge: user_badges (${input.userId}, ${input.badgeId}) conflicted on INSERT but no row exists to read back`,
      );
    }
    return { row: existingRow, inserted: false };
  }

  /**
   * The `point_events` half of a badge award. Raw SQL naming `ON CONFLICT ON CONSTRAINT
   * idempotent_award DO NOTHING`, mirroring `AttemptsGradingWriteRepository.awardPoints`
   * exactly (design constraint, this task) — never the repository's `isUniqueViolation`
   * helper, which reads `error.code` where Drizzle/pg puts the real SQLSTATE on
   * `error.cause.code`. `executor` has no default for the same one-transaction reason as
   * `awardBadge` above.
   *
   * Returns whether a row was actually inserted — the caller (the evaluator / the manual
   * award service) MUST only call this after confirming `awardBadge` itself inserted, so a
   * re-evaluation of an already-held badge never reaches this at all.
   */
  async awardBadgePoints(
    executor: DbExecutor,
    input: { userId: string; badgeId: string; points: number },
  ): Promise<{ inserted: boolean }> {
    const result = await executor.execute<{ id: string }>(sql`
      INSERT INTO point_events (user_id, source_type, source_id, points, reason)
      VALUES (${input.userId}, 'badge'::point_source, ${input.badgeId}::uuid, ${input.points}, NULL)
      ON CONFLICT ON CONSTRAINT idempotent_award DO NOTHING
      RETURNING id
    `);
    return { inserted: result.rows.length > 0 };
  }

  async listUserBadges(
    params: { userId: string; limit: number; after?: ListUserBadgesCursor },
    executor: DbExecutor = this.dbClient.db,
  ): Promise<UserBadgeJoinRow[]> {
    const whereParts = [eq(user_badges.userId, params.userId)];

    if (params.after !== undefined) {
      const cursorFilter = or(
        lt(user_badges.awardedAt, params.after.awardedAt),
        and(eq(user_badges.awardedAt, params.after.awardedAt), lt(user_badges.id, params.after.id)),
      );
      if (cursorFilter !== undefined) {
        whereParts.push(cursorFilter);
      }
    }

    const rows = await executor
      .select({
        id: user_badges.id,
        badgeId: badges.id,
        slug: badges.slug,
        kind: badges.kind,
        iconMediaId: badges.iconMediaId,
        pointsReward: badges.pointsReward,
        awardedBy: user_badges.awardedBy,
        reason: user_badges.reason,
        awardedAt: user_badges.awardedAt,
      })
      .from(user_badges)
      .innerJoin(badges, eq(badges.id, user_badges.badgeId))
      .where(and(...whereParts))
      .orderBy(desc(user_badges.awardedAt), desc(user_badges.id))
      .limit(params.limit);

    return rows;
  }

  // ——— GET/POST/PATCH/DELETE /admin/badges (Phase 7 badge-admin) ———

  /** `GET /admin/badges` (docs/05-API.md § Moderation (admin panel), owner ruling
   * 2026-08-30) — keyset-paginated on `badges.slug` (`badges` carries no `created_at`
   * column to sort newest-first by, and `slug` is already `UNIQUE`, so it doubles as the
   * ordering and the cursor's sole field, same reasoning `GET /admin/audit-log` gives for
   * `id` alone). Deliberately no `isActive` filter — this listing includes archived
   * badges, unlike `listActiveAutomaticBadges` above. */
  async listAdminBadges(
    params: { limit: number; after?: ListAdminBadgesCursor },
    executor: DbExecutor = this.dbClient.db,
  ): Promise<BadgeRow[]> {
    const filters: SQL[] = [];
    if (params.after !== undefined) {
      filters.push(gt(badges.slug, params.after.slug));
    }
    return executor
      .select()
      .from(badges)
      .where(filters.length > 0 ? and(...filters) : undefined)
      .orderBy(badges.slug)
      .limit(params.limit);
  }

  async insertBadge(input: InsertBadgeInput): Promise<BadgeRow> {
    const [row] = await this.dbClient.db
      .insert(badges)
      .values({
        slug: input.slug,
        kind: input.kind,
        iconMediaId: input.iconMediaId,
        rule: input.rule,
        pointsReward: input.pointsReward,
        isActive: input.isActive,
      })
      .returning();
    if (!row) {
      throw new Error('badges insert returned no row');
    }
    return row;
  }

  async updateBadge(id: string, patch: UpdateBadgePatch): Promise<BadgeRow> {
    const [row] = await this.dbClient.db
      .update(badges)
      .set(patch)
      .where(eq(badges.id, id))
      .returning();
    if (!row) {
      throw new Error('badges update returned no row');
    }
    return row;
  }

  async upsertBadgeTranslation(input: UpsertBadgeTranslationInput): Promise<void> {
    await this.dbClient.db
      .insert(badge_translations)
      .values({
        badgeId: input.badgeId,
        locale: input.locale,
        name: input.name,
        description: input.description,
      })
      .onConflictDoUpdate({
        target: [badge_translations.badgeId, badge_translations.locale],
        set: { name: input.name, description: input.description },
      });
  }

  /** `DELETE /admin/badges/{id}`'s `409 BADGE_IN_USE` guard — checked BEFORE the delete
   * (proactive, same precedent as `TaxonomyRepository.countContentTagLinks`) for the
   * common case. This check-then-act is NOT transactional, so `deleteBadge` below also
   * catches the `user_badges.badge_id` `ON DELETE RESTRICT` violation as a backstop for
   * an award landing in the gap between this count and the DELETE. */
  async countUserBadgesForBadge(badgeId: string): Promise<number> {
    const [row] = await this.dbClient.db
      .select({ count: sql<number>`count(*)::int` })
      .from(user_badges)
      .where(eq(user_badges.badgeId, badgeId));
    return row?.count ?? 0;
  }

  /** The proactive `countUserBadgesForBadge` check in `BadgesService.deleteBadge` is
   * check-then-act, not transactional — an award can land between the count and this
   * DELETE. Catches the `user_badges.badge_id` `ON DELETE RESTRICT` violation (pg 23503)
   * that race produces and maps it to the same `409 BADGE_IN_USE` the proactive check
   * throws, exactly like `TaxonomyRepository.deleteCategory` catches its own RESTRICT
   * race — never let the raw FK violation surface as an uncaught 500. */
  async deleteBadge(id: string): Promise<void> {
    try {
      await this.dbClient.db.delete(badges).where(eq(badges.id, id));
    } catch (error) {
      if (this.isForeignKeyViolation(error)) {
        throwBadgesDomainError(ErrorCode.BADGE_IN_USE);
      }
      throw error;
    }
  }

  /** Same traversal as `TaxonomyRepository.pgErrorCode`, including its message-substring
   * fallbacks (a driver/pool wrapper can lose the raw `code` field but keep it in the
   * message) — every module's repository owns this check itself rather than sharing a
   * util, matching the existing house pattern. */
  private pgErrorCode(error: unknown): string | undefined {
    let current: unknown = error;
    for (let depth = 0; depth < 6 && current !== undefined && current !== null; depth += 1) {
      if (typeof current === 'object' && current !== null) {
        const code = (current as { code?: unknown }).code;
        if (typeof code === 'string' && /^\d{5}$/.test(code)) {
          return code;
        }
        const message = (current as { message?: unknown }).message;
        if (typeof message === 'string') {
          if (
            message.includes('23503') ||
            message.includes('23001') ||
            message.includes('violates foreign key constraint') ||
            message.includes('violates RESTRICT')
          ) {
            return '23503';
          }
          if (message.includes('23505') || message.includes('duplicate key value')) {
            return '23505';
          }
        }
        current = (current as { cause?: unknown }).cause;
      } else {
        break;
      }
    }
    return undefined;
  }

  isUniqueViolation(error: unknown): boolean {
    return this.pgErrorCode(error) === '23505';
  }

  isForeignKeyViolation(error: unknown): boolean {
    const code = this.pgErrorCode(error);
    return code === '23503' || code === '23001';
  }
}
