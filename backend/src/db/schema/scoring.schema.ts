import { index, integer, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

import { auth_user } from './auth.schema';
import { pointSourceEnum } from './enums';

/**
 * See docs/04-DATA-MODEL.md § 8 — Scoring, badges, certificates.
 *
 * Only `point_events` is pulled forward into Phase 5 (owner decision 2026-08-06): the
 * phase test "a replayed submit awards points exactly once" needs the ledger table.
 * `user_stats`, `leaderboard_entries`, `badges` and the `scoring.rebuild` job stay in
 * Phase 6.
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
