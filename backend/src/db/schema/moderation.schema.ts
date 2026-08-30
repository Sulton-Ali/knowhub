import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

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
    // reason. This single CHECK enforces it by naming the one decision that does NOT need
    // a reason rather than enumerating the two that do.
    check(
      'rejection_needs_reason',
      sql`${table.decision} = 'approved'::moderation_decision OR (${table.reason} IS NOT NULL AND length(trim(${table.reason})) >= 10)`,
    ),
    // P7-T19: before this index, the PK was the only index on the table, so every
    // "latest review for this target" lookup (ContentRepository#findLatestReview,
    // AssessmentRepository#findLatestReview/#findLatestReviewsForTestIds,
    // LibraryRepository#findLatestReviews) was a seq scan over every decision ever made,
    // growing without bound. Mirrors `audit_log_target`'s shape (identity.schema.ts) —
    // same "one shared table, filter by target, order by created_at DESC" read pattern.
    // `id` is not in the key: `.desc()` composite indexes tie-break fine on `created_at`
    // alone for these reads (a page-sized "reduce to latest per target in JS" loop, not a
    // single-row LIMIT 1 that needs a deterministic tie-break baked into the index scan
    // order — `findLatestReviewsForTestIds`' own `id` tie-break is a JS `>=` compare on
    // already-fetched rows, not an ORDER BY clause this index would serve). Adding `id`
    // would only widen the index for no read this table currently runs.
    // `ModerationRepository#findLatestReviewRevisionNos` filters by `target_id` alone
    // (no `target_type` predicate — it batches across a mixed-type queue page), so it
    // does not get an index-condition seek on this index's leading column; `target_type`
    // has only five values, though, so the planner can still walk this index instead of
    // the heap when it chooses to. Not changing that query's WHERE clause — no code
    // changes in this task, and correctness does not depend on it.
    index('moderation_reviews_target').on(table.targetType, table.targetId, table.createdAt.desc()),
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
