import { sql } from 'drizzle-orm';
import { check, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { auth_user } from './auth.schema';
import { moderationDecisionEnum, reportStatusEnum } from './enums';

/** See docs/04-DATA-MODEL.md § 9 — Learning paths, engagement, moderation. */
export const moderation_reviews = pgTable(
  'moderation_reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // content | library_item | test | path | teacher_application — polymorphic, no FK
    // (the reviewed thing can outlive or predate the review; matched by service code).
    targetType: text('target_type').notNull(),
    targetId: uuid('target_id').notNull(),
    revisionNo: integer('revision_no'),
    reviewerId: text('reviewer_id')
      .notNull()
      .references(() => auth_user.id, { onDelete: 'restrict' }),
    decision: moderationDecisionEnum('decision').notNull(),
    reason: text('reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // Only 'approved' is exempt — both 'rejected' and 'changes_requested' need a real
    // reason (owner ruling 2026-08-29), which this single CHECK already enforces because
    // it names the one decision that does NOT need a reason rather than enumerating the
    // two that do.
    check(
      'rejection_needs_reason',
      sql`${table.decision} = 'approved'::moderation_decision OR (${table.reason} IS NOT NULL AND length(trim(${table.reason})) >= 10)`,
    ),
  ],
);

export const reports = pgTable('reports', {
  id: uuid('id').primaryKey().defaultRandom(),
  reporterId: text('reporter_id').references(() => auth_user.id, { onDelete: 'set null' }),
  targetType: text('target_type').notNull(),
  targetId: uuid('target_id').notNull(),
  reason: text('reason').notNull(),
  details: text('details'),
  status: reportStatusEnum('status').notNull().default('open'),
  resolvedBy: text('resolved_by').references(() => auth_user.id),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
