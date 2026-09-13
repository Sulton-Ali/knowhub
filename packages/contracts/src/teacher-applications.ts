import { z } from 'zod';

import { cursorPaginationMetaSchema } from './cursor-pagination.js';
import { personSummarySchema } from './people.js';

/**
 * Teacher application shapes (docs/05-API.md § Moderation (admin panel) — apply, list,
 * decide; `backend/src/db/schema/identity.schema.ts` `teacher_applications` — not yet in
 * `04-DATA-MODEL.md`'s own prose, per the task's pointer to the schema file directly).
 *
 * `teacher_applications.status` reuses `verification_status`
 * (`none | pending | verified | rejected`) — the same enum `teacher_profiles.status`
 * uses. An application is created `pending` and only ever decided to `verified` or
 * `rejected`; `none` is not a reachable application status (it is `teacher_profiles`'
 * pre-application default) and is deliberately absent from `TEACHER_APPLICATION_STATUSES`
 * below — narrower than the DB enum on purpose, the same posture `content.ts`'s
 * `ACCESS_LEVELS` takes on `access_level`.
 */
export const TEACHER_APPLICATION_STATUSES = ['pending', 'verified', 'rejected'] as const;
export const teacherApplicationStatusSchema = z.enum(TEACHER_APPLICATION_STATUSES);
export type TeacherApplicationStatus = z.infer<typeof teacherApplicationStatusSchema>;

/**
 * One `teacher_applications` row, moderator- and applicant-facing alike — there is no
 * secret field on this table (unlike attempts/questions), so one shape serves both `GET
 * /moderation/applications` and the applicant's own `POST /me/teacher-application`
 * response.
 *
 * `applicant` (`personSummarySchema`, `./people.js`) is the SAME user `userId` names,
 * resolved to a display name (docs/05-API.md § Moderation "Person summaries" — owner
 * finding, 2026-09-13). Additive: `userId` is unchanged. On the self-apply/decide-response
 * paths this is simply the caller's/applicant's own summary.
 */
export const teacherApplicationSchema = z.object({
  id: z.uuid(),
  userId: z.string(),
  applicant: personSummarySchema,
  motivation: z.string(),
  credentials: z.string(),
  subjectIds: z.array(z.uuid()),
  status: teacherApplicationStatusSchema,
  reviewedBy: z.string().nullable(),
  reviewedAt: z.iso.datetime().nullable(),
  reason: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type TeacherApplication = z.infer<typeof teacherApplicationSchema>;

/**
 * `POST /me/teacher-application` (docs/05-API.md § Moderation — apply). `motivation` and
 * `credentials` are `NOT NULL` text columns with no length CHECK in the schema, so this
 * enforces only non-emptiness — not an invented minimum the DB does not pin.
 * `subjectIds` requires at least one: the column defaults to `'{}'::uuid[]` at the DB
 * level (nothing forbids an empty array being stored), but an application naming zero
 * subjects is not a reviewable application — flagged: this minimum is a contract-layer
 * judgment call, not a DB constraint.
 *
 * `409 TEACHER_APPLICATION_ALREADY_PENDING` when the caller already has a `pending` row
 * (`one_pending_application`, a partial unique index on `(user_id) WHERE status =
 * 'pending'`). `409 TEACHER_ALREADY_VERIFIED` when the caller's `teacher_profiles.status`
 * is already `verified` — the applicant already holds the thing they are applying for.
 * `403 ACCOUNT_NOT_ACTIVE` when the caller's own `user_profiles.status` is not `active`
 * (owner ruling, 2026-08-29) — a suspended or soft-deleted account cannot apply, checked
 * before either `409` above.
 */
export const applyTeacherRequestSchema = z.strictObject({
  motivation: z.string().min(1),
  credentials: z.string().min(1),
  subjectIds: z.array(z.uuid()).min(1),
});
export type ApplyTeacherRequest = z.infer<typeof applyTeacherRequestSchema>;

/** `GET /moderation/applications` query — optional `status` filter, cursor pagination. */
export const teacherApplicationsQuerySchema = z.object({
  status: teacherApplicationStatusSchema.optional(),
  limit: z.coerce.number().int().optional(),
  cursor: z.string().optional(),
});
export type TeacherApplicationsQuery = z.infer<typeof teacherApplicationsQuerySchema>;

export const teacherApplicationsResponseSchema = z.object({
  data: z.array(teacherApplicationSchema),
  meta: cursorPaginationMetaSchema,
});
export type TeacherApplicationsResponse = z.infer<typeof teacherApplicationsResponseSchema>;

/**
 * `POST /moderation/applications/{id}/decide`. Modelled as a discriminated union on
 * `decision` the same way `createContentRequestSchema` (`content.ts`) requires `videoUrl`
 * only for `type: 'video'` — `reason` is structurally required for `rejected`, not a
 * refinement. `reason` uses the same ≥ 10 char floor as `moderationRejectRequestSchema`
 * (`moderation.ts`) for consistency, though — flagged — `teacher_applications` carries no
 * `rejection_needs_reason`-style CHECK the way `moderation_reviews` does; the floor is
 * contract-only here.
 *
 * `409 ALREADY_DECIDED` when the targeted application is not currently `pending`.
 * `409 TEACHER_APPLICANT_NOT_ACTIVE` when the targeted application's `userId` no longer
 * has `user_profiles.status = 'active'` (owner ruling, 2026-08-29) — checked for either
 * `decision` value, not just `approved`.
 */
export const decideTeacherApplicationRequestSchema = z.discriminatedUnion('decision', [
  z.strictObject({ decision: z.literal('approved') }),
  z.strictObject({ decision: z.literal('rejected'), reason: z.string().trim().min(10) }),
]);
export type DecideTeacherApplicationRequest = z.infer<typeof decideTeacherApplicationRequestSchema>;

/**
 * `GET /me/teacher-application` response (docs/05-API.md § Moderation — owner ruling
 * 2026-08-29). The caller's LATEST `teacher_applications` row, narrowed to
 * `id`/`status`/`reason`/`createdAt`/`reviewedAt` — deliberately NOT the full
 * `teacherApplicationSchema` shape: the applicant already has their own
 * `motivation`/`credentials`/`subjectIds` (they wrote them), so this endpoint answers
 * "where does my application stand", not "what did I submit". `id` IS kept (unlike those
 * fields): `application.approved`/`application.rejected` notifications carry
 * `{applicationId}`, so a client needs it here to confirm a notification's `applicationId`
 * still matches the caller's LATEST row rather than a superseded one (e.g. rejected, then
 * reapplied). `404 NOT_FOUND` when the caller has never applied — there is no empty-object
 * response for that case.
 */
export const meTeacherApplicationSchema = z.object({
  id: z.uuid(),
  status: teacherApplicationStatusSchema,
  reason: z.string().nullable(),
  createdAt: z.iso.datetime(),
  reviewedAt: z.iso.datetime().nullable(),
});
export type MeTeacherApplication = z.infer<typeof meTeacherApplicationSchema>;
