import { z } from 'zod';

import { cursorPaginationMetaSchema } from './cursor-pagination.js';

/**
 * Super-admin user/role management and the audit log, plus the moderator platform
 * dashboard (docs/05-API.md § Moderation (admin panel); `04-DATA-MODEL.md` § 1 —
 * `user_roles`, § 9 — `audit_log`).
 */

export const USER_ROLES = ['student', 'teacher', 'moderator', 'super_admin'] as const;
export const userRoleSchema = z.enum(USER_ROLES);
export type UserRole = z.infer<typeof userRoleSchema>;

export const ACCOUNT_STATUSES = ['active', 'suspended', 'deleted'] as const;
export const accountStatusSchema = z.enum(ACCOUNT_STATUSES);
export type AccountStatus = z.infer<typeof accountStatusSchema>;

/**
 * `GET /admin/users` row — `auth_user` (better-auth, read-only per ADR-003) joined to
 * `user_profiles` and the caller's `user_roles`. `email`/`name` are read straight off
 * `auth_user`; nothing here writes to an `auth_*` table.
 */
export const adminUserSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  status: accountStatusSchema,
  roles: z.array(userRoleSchema),
  createdAt: z.iso.datetime(),
});
export type AdminUser = z.infer<typeof adminUserSchema>;

/**
 * `GET /admin/users` query. `role`/`status` filters and `q` (name/email search) are
 * flagged — reasonable for an admin user-management screen but not pinned by the doc,
 * which names only the endpoint.
 */
export const adminUsersQuerySchema = z.object({
  role: userRoleSchema.optional(),
  status: accountStatusSchema.optional(),
  q: z.string().optional(),
  limit: z.coerce.number().int().optional(),
  cursor: z.string().optional(),
});
export type AdminUsersQuery = z.infer<typeof adminUsersQuerySchema>;

export const adminUsersResponseSchema = z.object({
  data: z.array(adminUserSchema),
  meta: cursorPaginationMetaSchema,
});
export type AdminUsersResponse = z.infer<typeof adminUsersResponseSchema>;

/**
 * `POST /admin/users/{id}/roles` — grant. `user_roles` primary keys on `(user_id, role)`,
 * so granting a role the user already holds is an idempotent no-op, same posture as
 * `POST /badges/{id}/award`. Response is the user's updated `adminUserSchema` row.
 */
export const grantUserRoleRequestSchema = z.strictObject({
  role: userRoleSchema,
});
export type GrantUserRoleRequest = z.infer<typeof grantUserRoleRequestSchema>;

/**
 * `DELETE /admin/users/{id}/roles` — revoke, `role` as a query param rather than a DELETE
 * body (flagged judgment call — `?role=` avoids the non-standard "DELETE with a JSON
 * body" shape every other write endpoint in this contract package avoids). Revoking a
 * role the user does not hold is an idempotent no-op, not a `404`. Response is the user's
 * updated `adminUserSchema` row.
 *
 * Flagged, out of scope: nothing here guards against revoking a user's last role.
 * A super_admin may not revoke their own super_admin role (owner ruling, 2026-08-29):
 * that attempt is rejected with `CANNOT_REVOKE_OWN_SUPER_ADMIN` (see docs/05-API.md
 * § Error catalogue).
 */
export const revokeUserRoleQuerySchema = z.strictObject({
  role: userRoleSchema,
});
export type RevokeUserRoleQuery = z.infer<typeof revokeUserRoleQuerySchema>;

/**
 * `GET /admin/audit-log` row (`04-DATA-MODEL.md` § 9). `id` is a string even though
 * `audit_log.id` is `bigserial` — flagged judgment call: a `bigserial` can exceed
 * `Number.MAX_SAFE_INTEGER` in a busy, long-lived table, and JSON has no distinct integer
 * type, so this contract treats it the safe way a Postgres `bigint` crossing a JSON
 * boundary should be treated, rather than assume today's row count never gets there.
 * `before`/`after` are opaque snapshots, not user-authored rich text — ADR-005 does not
 * apply to them.
 */
export const auditLogEntrySchema = z.object({
  id: z.string(),
  actorId: z.string().nullable(),
  action: z.string(),
  targetType: z.string(),
  targetId: z.uuid().nullable(),
  before: z.record(z.string(), z.unknown()).nullable(),
  after: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.iso.datetime(),
});
export type AuditLogEntry = z.infer<typeof auditLogEntrySchema>;

/** `GET /admin/audit-log` query — optional `targetType`/`actorId` filters, cursor. */
export const auditLogQuerySchema = z.object({
  targetType: z.string().optional(),
  actorId: z.string().optional(),
  limit: z.coerce.number().int().optional(),
  cursor: z.string().optional(),
});
export type AuditLogQuery = z.infer<typeof auditLogQuerySchema>;

export const auditLogResponseSchema = z.object({
  data: z.array(auditLogEntrySchema),
  meta: cursorPaginationMetaSchema,
});
export type AuditLogResponse = z.infer<typeof auditLogResponseSchema>;

/**
 * `GET /admin/stats` — the platform dashboard (docs/05-API.md § Moderation: "users,
 * content, attempts, pass rates, queue depth"). Fully derived: no `admin_stats`- or
 * `platform_stats`-shaped table exists anywhere in `04-DATA-MODEL.md`, so every field
 * below is this task's minimal reading of the task text against the tables that already
 * exist, flagged in full rather than invented silently:
 *
 * - `users` — PARTITION, settled by owner ruling 2026-08-31 (phase-7/t29, closing the
 *   "total 6 vs. 5 students + 2 teachers" dev-stack defect): `total` is `COUNT(*)` from
 *   `user_profiles`; `teachers` is the count of distinct users holding the `teacher`
 *   `user_roles` row; `students` is everyone else, `total - teachers`. `user_roles` rows
 *   stay additive in storage — a verified teacher keeps their `student` row too
 *   (`04-DATA-MODEL.md` § 1: "a teacher is also a student") — but this dashboard
 *   breakdown is deliberately a partition, so `total` always equals
 *   `users.students + users.teachers`, the same reconciling shape the `content` and
 *   `attempts` cards below already have.
 * - `content` — `COUNT(*)` from `content_items` (published vs. in_review), the same
 *   `content_status` values `content.ts` already models.
 * - `attempts` — `COUNT(*)`/pass rate from `test_attempts`, same "graded" scope
 *   (`submitted`/`expired` only) and same null-not-zero-on-empty rule
 *   `testAnalyticsResponseSchema` (`assessment.ts`) already pins for the identical
 *   division-by-zero case.
 * - `moderationQueueDepth` — `COUNT(*)` of `status = 'in_review'` across the same four
 *   tables `GET /moderation/queue` unifies, plus `teacher_applications.status =
 *   'pending'` and `reports.status = 'open'` — flagged: the doc says "queue depth"
 *   singular with no further detail, so whether teacher applications and reports count
 *   toward the same number or need their own fields is this task's guess, not a pinned
 *   shape.
 *
 * Nothing here is a stored/cached value (`AGENTS.md` hard rule 7) — every field is
 * computed at request time; there is no cache table to mark rebuildable.
 */
export const adminStatsResponseSchema = z.object({
  users: z.object({
    total: z.number().int().nonnegative(),
    students: z.number().int().nonnegative(),
    teachers: z.number().int().nonnegative(),
  }),
  content: z.object({
    published: z.number().int().nonnegative(),
    inReview: z.number().int().nonnegative(),
  }),
  attempts: z.object({
    graded: z.number().int().nonnegative(),
    passed: z.number().int().nonnegative(),
    passRatePercent: z.number().nullable(),
  }),
  moderationQueueDepth: z.number().int().nonnegative(),
  computedAt: z.iso.datetime(),
});
export type AdminStatsResponse = z.infer<typeof adminStatsResponseSchema>;

/**
 * `GET /me/roles` (docs/05-API.md § Moderation (admin panel), owner ruling R1,
 * 2026-08-31) — the caller's own `user_roles` rows, values only. Reuses `userRoleSchema`
 * above rather than declaring a second copy of the same `user_role` enum: this endpoint
 * and `POST`/`DELETE /admin/users/{id}/roles` describe the same underlying table, one
 * self-service and one super_admin-only. `roles: []` (never a `404`) for a user who holds
 * no rows — the same "row absence is a valid empty state, not an error" posture
 * `adminUserSchema.roles` already takes for a freshly signed-up student before any grant.
 * No `grantedBy`/`grantedAt`: this is for role-aware navigation (which sections of the app
 * to show), not an audit trail — `auditLogEntrySchema` already carries who granted a role
 * and when for anyone who needs that.
 */
export const meRolesResponseSchema = z.object({
  roles: z.array(userRoleSchema),
});
export type MeRolesResponse = z.infer<typeof meRolesResponseSchema>;
