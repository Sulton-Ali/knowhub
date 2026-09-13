import { z } from 'zod';

import { cursorPaginationMetaSchema } from './cursor-pagination.js';
import { personSummarySchema } from './people.js';

/**
 * The unified moderation queue and its two decision endpoints (docs/05-API.md §
 * Moderation (admin panel); docs/04-DATA-MODEL.md § 9 — `moderation_reviews`).
 *
 * `MODERATION_TARGET_TYPES` covers the four content-status-driven tables `GET
 * /moderation/queue` unifies — content, library items, tests and paths (task scope,
 * docs/05-API.md § Moderation: "unified across content, library, tests, paths"). Teacher
 * applications also write `moderation_reviews.target_type = 'teacher_application'`
 * (`04-DATA-MODEL.md` § 9 comment) but have their own queue/decide pair
 * (`teacher-applications.ts`) and are deliberately not a member of this union.
 */
export const MODERATION_TARGET_TYPES = ['content', 'library_item', 'test', 'path'] as const;
export const moderationTargetTypeSchema = z.enum(MODERATION_TARGET_TYPES);
export type ModerationTargetType = z.infer<typeof moderationTargetTypeSchema>;

/**
 * `moderation_decision` (`04-DATA-MODEL.md` § 9) has all three DB values, but only two
 * endpoints exist (docs/05-API.md § Moderation): `changes_requested` is a body option on
 * `POST /moderation/{targetType}/{id}/reject`, not a third endpoint — see that doc
 * section's "`changes_requested` semantics" paragraph (owner ruling, 2026-08-29).
 */
export const MODERATION_DECISIONS = ['approved', 'rejected', 'changes_requested'] as const;
export const moderationDecisionSchema = z.enum(MODERATION_DECISIONS);
export type ModerationDecision = z.infer<typeof moderationDecisionSchema>;

/**
 * One `GET /moderation/queue` row — a target currently `status = 'in_review'` in one of
 * the four unified tables.
 *
 * Two fields are flagged, not pinned:
 * - `submittedAt` — none of the four tables has a column literally named "submitted at".
 *   This reads `updated_at` (the closest analog: the timestamp last touched when the
 *   status transition into `in_review` happened) — NOT authoritative if a table is ever
 *   touched by something else while `in_review`, which today none of the four are.
 * - `revisionNo` — `moderation_reviews.revision_no` lives on the review ROW, written when
 *   a decision is made; none of the four target tables carries a "current revision"
 *   counter of their own. This is the `revision_no` of the target's most recent
 *   `moderation_reviews` row, or `null` for a first-time submission with no prior
 *   decision. A precise "which revision is THIS submission" concept does not exist in the
 *   schema as given.
 *
 * `title` and `locale` are resolved from the target's `original_locale` translation, not
 * the viewer's `Accept-Language` — a moderator reviews the content as authored, not as it
 * would render for an arbitrary reader.
 *
 * `authorId` is not a single column name across the four tables — it unifies whichever
 * column each target uses to record who owns it: `content.author_id`, `tests.author_id`
 * and `learning_paths.author_id` directly, but `library_items.submitted_by` (that table
 * has no `author_id` column).
 *
 * `author` (`personSummarySchema`, `./people.js`) is the SAME user `authorId` names,
 * resolved to a display name (docs/05-API.md § Moderation "Person summaries" — owner
 * finding, 2026-09-13). Additive: `authorId` is unchanged.
 */
export const moderationQueueItemSchema = z.object({
  targetType: moderationTargetTypeSchema,
  targetId: z.uuid(),
  title: z.string(),
  locale: z.string(),
  authorId: z.string(),
  author: personSummarySchema,
  submittedAt: z.iso.datetime(),
  revisionNo: z.number().int().nonnegative().nullable(),
});
export type ModerationQueueItem = z.infer<typeof moderationQueueItemSchema>;

/** `GET /moderation/queue` query — cursor pagination, optional `targetType` filter. */
export const moderationQueueQuerySchema = z.object({
  targetType: moderationTargetTypeSchema.optional(),
  limit: z.coerce.number().int().optional(),
  cursor: z.string().optional(),
});
export type ModerationQueueQuery = z.infer<typeof moderationQueueQuerySchema>;

export const moderationQueueResponseSchema = z.object({
  data: z.array(moderationQueueItemSchema),
  meta: cursorPaginationMetaSchema,
});
export type ModerationQueueResponse = z.infer<typeof moderationQueueResponseSchema>;

/** `POST /moderation/{targetType}/{id}/approve` — no body fields. */
export const moderationApproveRequestSchema = z.strictObject({});
export type ModerationApproveRequest = z.infer<typeof moderationApproveRequestSchema>;

/**
 * `POST /moderation/{targetType}/{id}/reject` — `reason` is `rejection_needs_reason`'s
 * `length(trim(reason)) >= 10` restated at the contract layer (`04-DATA-MODEL.md` § 9).
 *
 * `decision` folds `changes_requested` into this endpoint instead of adding a third one
 * (owner ruling, 2026-08-29 — see docs/05-API.md § Moderation). Defaults to `'rejected'`
 * so an existing caller that only ever sent `{ reason }` keeps working unchanged.
 */
export const moderationRejectRequestSchema = z.strictObject({
  reason: z.string().trim().min(10),
  decision: z.enum(['rejected', 'changes_requested']).default('rejected'),
});
export type ModerationRejectRequest = z.infer<typeof moderationRejectRequestSchema>;

/**
 * Response for both `approve` and `reject` — the `moderation_reviews` row the call
 * inserted. `409 ALREADY_DECIDED` when `targetType`/`id` is not currently `in_review`.
 */
export const moderationReviewSchema = z.object({
  id: z.uuid(),
  targetType: moderationTargetTypeSchema,
  targetId: z.uuid(),
  revisionNo: z.number().int().nonnegative().nullable(),
  reviewerId: z.string(),
  decision: moderationDecisionSchema,
  reason: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type ModerationReview = z.infer<typeof moderationReviewSchema>;
