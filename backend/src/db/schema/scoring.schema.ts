import { date, index, integer, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

import { auth_user } from './auth.schema';
import { pointSourceEnum } from './enums';

/**
 * See docs/04-DATA-MODEL.md § 8 — Scoring, badges, certificates.
 *
 * `point_events` was pulled forward into Phase 5 (owner decision 2026-08-06): the phase
 * test "a replayed submit awards points exactly once" needed the ledger table. This file
 * now also carries `user_stats` and `leaderboard_entries` — the two Phase 6 caches that
 * are derived from that ledger. `badges` and `certificates` live in their own schema
 * files (badges.schema.ts, certificates.schema.ts) — see those for why.
 */
export const point_events = pgTable(
  'point_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id')
      .notNull()
      .references(() => auth_user.id, { onDelete: 'cascade' }),
    sourceType: pointSourceEnum('source_type').notNull(),
    sourceId: uuid('source_id'),
    points: integer('points').notNull(),
    reason: text('reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // Plain UNIQUE treats NULLs as distinct and would let duplicate manual grants
    // through. NULLS NOT DISTINCT is what makes point awards idempotent.
    unique('idempotent_award')
      .on(table.userId, table.sourceType, table.sourceId)
      .nullsNotDistinct(),
    index('point_events_user').on(table.userId, table.createdAt.desc()),
  ],
);

/**
 * Derived cache — safe to DROP and rebuild. Fully recomputable from `point_events` and
 * `test_attempts`; a `scoring.rebuild` job does exactly that and is the recovery
 * procedure if it ever drifts. Never `UPDATE user_stats.total_points` directly — insert a
 * `point_events` row and let the stats job follow (hard rule).
 */
export const user_stats = pgTable('user_stats', {
  userId: text('user_id')
    .primaryKey()
    .references(() => auth_user.id, { onDelete: 'cascade' }),
  totalPoints: integer('total_points').notNull().default(0),
  testsAttempted: integer('tests_attempted').notNull().default(0),
  testsPassed: integer('tests_passed').notNull().default(0),
  certificatesCount: integer('certificates_count').notNull().default(0),
  currentStreakDays: integer('current_streak_days').notNull().default(0),
  longestStreakDays: integer('longest_streak_days').notNull().default(0),
  lastActiveDate: date('last_active_date'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/**
 * Materialised by a scheduled job — also a derived cache, recomputable the same way as
 * `user_stats`.
 *
 * No primary key: PostgreSQL forces every PRIMARY KEY column NOT NULL, but `scopeId` is
 * NULL for the global scope by design (docs/04-DATA-MODEL.md § 8, owner ruling
 * 2026-08-28). `leaderboard_entry_unique` is `UNIQUE NULLS NOT DISTINCT` instead — the
 * same pattern `point_events.idempotent_award` uses above — so two rows for the same
 * (scope, NULL scopeId, period, userId) still collide instead of silently duplicating.
 */
export const leaderboard_entries = pgTable(
  'leaderboard_entries',
  {
    scope: text('scope').notNull(), // global | category | teacher
    scopeId: uuid('scope_id'), // NULL for global
    period: text('period').notNull(), // all_time | monthly | weekly
    userId: text('user_id')
      .notNull()
      .references(() => auth_user.id, { onDelete: 'cascade' }),
    rank: integer('rank').notNull(),
    points: integer('points').notNull(),
    computedAt: timestamp('computed_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique('leaderboard_entry_unique')
      .on(table.scope, table.scopeId, table.period, table.userId)
      .nullsNotDistinct(),
    // `leaderboard_entry_unique`'s equality prefix (scope, scope_id, period) serves the
    // partition filter, but `rank` is in no index — every GET /leaderboard read
    // (LeaderboardReadRepository#listEntries) sorts the whole partition by (rank,
    // user_id) to build its cursor page. This covering index carries the full read shape
    // so global/all_time — the largest partition, on an unauthenticated endpoint — never
    // needs a sort or a heap lookup.
    index('leaderboard_entries_read').on(
      table.scope,
      table.scopeId,
      table.period,
      table.rank,
      table.userId,
    ),
  ],
);
