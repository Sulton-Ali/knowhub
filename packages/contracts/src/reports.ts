import { z } from 'zod';

import { cursorPaginationMetaSchema } from './cursor-pagination.js';
import { MODERATION_TARGET_TYPES, moderationTargetTypeSchema } from './moderation.js';

/**
 * User-filed content reports (docs/05-API.md § Moderation (admin panel) — `POST
 * /reports`, `GET /moderation/reports`, `POST /moderation/reports/{id}/resolve`;
 * `04-DATA-MODEL.md` § 9 — `reports`).
 *
 * `reports.target_type` is plain `text` in the schema, not a Postgres enum — this reuses
 * `moderation.ts`'s `MODERATION_TARGET_TYPES` (`content | library_item | test | path`)
 * because those are the only browsable entities a reporting user can currently reach.
 * Flagged, not pinned: reporting a teacher profile or another user directly is a
 * plausible future need `reports.target_type` could carry, but nothing in the doc or the
 * schema names it, so it is out of scope here pending an owner ruling.
 */
export const REPORT_TARGET_TYPES = MODERATION_TARGET_TYPES;
export const reportTargetTypeSchema = moderationTargetTypeSchema;

export const REPORT_STATUSES = ['open', 'resolved', 'dismissed'] as const;
export const reportStatusSchema = z.enum(REPORT_STATUSES);
export type ReportStatus = z.infer<typeof reportStatusSchema>;

/** One `reports` row. `reporterId` is nullable — `ON DELETE SET NULL` on the reporter. */
export const reportSchema = z.object({
  id: z.uuid(),
  reporterId: z.string().nullable(),
  targetType: reportTargetTypeSchema,
  targetId: z.uuid(),
  reason: z.string(),
  details: z.string().nullable(),
  status: reportStatusSchema,
  resolvedBy: z.string().nullable(),
  resolvedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type Report = z.infer<typeof reportSchema>;

/**
 * `POST /reports` — `reason` is free text; `reports.reason` carries no DB enum, so this
 * does not invent a fixed reason-category list either (flagged: a future `REPORT_REASONS`
 * enum is plausible product work, not something this schema decides). No uniqueness
 * constraint stops the same user reporting the same target twice.
 */
export const createReportRequestSchema = z.strictObject({
  targetType: reportTargetTypeSchema,
  targetId: z.uuid(),
  reason: z.string().min(1),
  details: z.string().min(1).optional(),
});
export type CreateReportRequest = z.infer<typeof createReportRequestSchema>;

/** `GET /moderation/reports` query — optional `status`/`targetType` filters. */
export const reportsQuerySchema = z.object({
  status: reportStatusSchema.optional(),
  targetType: reportTargetTypeSchema.optional(),
  limit: z.coerce.number().int().optional(),
  cursor: z.string().optional(),
});
export type ReportsQuery = z.infer<typeof reportsQuerySchema>;

export const reportsResponseSchema = z.object({
  data: z.array(reportSchema),
  meta: cursorPaginationMetaSchema,
});
export type ReportsResponse = z.infer<typeof reportsResponseSchema>;

/**
 * `POST /moderation/reports/{id}/resolve`. `resolved`/`dismissed` only — a report starts
 * `open` and this endpoint never sets it back.
 *
 * Flagged, deliberately omitted: the task description mentions an optional resolution
 * "note", but `reports` has no column to hold one (no `resolution_note` or similar) and
 * this task is contracts-only — inventing a migration is a hard-rule violation
 * (`AGENTS.md` rule 2). Not included here; a future schema change would need to add the
 * column before this contract can carry the field.
 *
 * `409 ALREADY_DECIDED` when the targeted report is not currently `open`.
 */
export const resolveReportRequestSchema = z.strictObject({
  status: z.enum(['resolved', 'dismissed']),
});
export type ResolveReportRequest = z.infer<typeof resolveReportRequestSchema>;
