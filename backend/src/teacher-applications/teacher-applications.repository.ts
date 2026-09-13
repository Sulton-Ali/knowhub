import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, lt, or } from 'drizzle-orm';

import type { DbExecutor } from '../audit/audit.repository';
import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { auth_user } from '../db/schema/auth.schema';
import {
  teacher_applications,
  teacher_profiles,
  user_profiles,
} from '../db/schema/identity.schema';

export type TeacherApplicationRow = typeof teacher_applications.$inferSelect;

export type InsertTeacherApplicationInput = {
  userId: string;
  motivation: string;
  credentials: string;
  subjectIds: string[];
};

export type ListTeacherApplicationsCursor = { createdAt: Date; id: string };

export type ListTeacherApplicationsParams = {
  status?: TeacherApplicationRow['status'];
  limit: number;
  after?: ListTeacherApplicationsCursor;
};

export type DecideTeacherApplicationInput = {
  id: string;
  status: 'verified' | 'rejected';
  reviewedBy: string;
  reviewedAt: Date;
  reason: string | null;
};

/**
 * `one_pending_application` — the partial unique index on `teacher_applications (user_id)
 * WHERE status = 'pending'` (`docs/04-DATA-MODEL.md` § 3,
 * `backend/src/db/schema/identity.schema.ts`). Named the same way
 * `attempts-start.repository.ts` names `ONE_ACTIVE_ATTEMPT_CONSTRAINT`, for the same
 * reason: `isUniqueViolationOnConstraint` below needs the exact constraint name to tell
 * this conflict apart from any other unique violation on the table.
 */
export const ONE_PENDING_APPLICATION_CONSTRAINT = 'one_pending_application';

/**
 * Reads the Postgres error off `(error as {cause}).cause.{code,constraint}`, NOT
 * `error.code` directly — same verified shape `attempts-start.repository.ts`'s own
 * `pgError` documents for this repo's pinned `drizzle-orm@0.45.2` + `pg@8.22.0`: a plain
 * `insert().values()` conflict throws a wrapper `Error` whose own `code` is `undefined`;
 * `code`/`constraint` live on `.cause`, the raw driver error.
 */
function pgError(error: unknown): { code?: string; constraint?: string } | undefined {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  const cause = (error as { cause?: unknown }).cause;
  if (typeof cause !== 'object' || cause === null) {
    return undefined;
  }
  const record = cause as { code?: unknown; constraint?: unknown };
  return {
    code: typeof record.code === 'string' ? record.code : undefined,
    constraint: typeof record.constraint === 'string' ? record.constraint : undefined,
  };
}

/**
 * `personSummarySchema.displayName` (`05-API.md` § Moderation "Person summaries",
 * owner ruling 2026-09-13) — `auth_user.name` is `NOT NULL` but carries no non-blank
 * CHECK, so an empty or whitespace-only name falls back to the LOCAL PART of
 * `auth_user.email` (the substring before `@`) rather than surfacing a blank
 * `displayName`, which `personSummarySchema`'s own `z.string().min(1)` would reject.
 * Duplicated verbatim in `ModerationRepository` (module-local repositories, the same
 * convention `CertificatesRepository`/`LeaderboardReadRepository` already follow for
 * their own `displayName` reads) — not shared, so keep any future change to this rule in
 * sync across both call sites.
 */
function resolveDisplayName(name: string, email: string): string {
  const trimmed = name.trim();
  if (trimmed.length > 0) {
    return trimmed;
  }
  const at = email.indexOf('@');
  return at === -1 ? email : email.slice(0, at);
}

/**
 * The `teacher_applications` sub-domain's DB access (docs/04-DATA-MODEL.md § 3). Holds no
 * answer-secrecy column — nothing here needs an allow-list entry.
 */
@Injectable()
export class TeacherApplicationsRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  isUniqueViolationOnConstraint(error: unknown, constraintName: string): boolean {
    const info = pgError(error);
    return info?.code === '23505' && info.constraint === constraintName;
  }

  /** `teacher_profiles.status` for the "already verified" pre-check — `undefined` when the
   * caller has never had a `teacher_profiles` row created (the ordinary case before their
   * first application). `TeacherApplicationRow['status']` is the shared `verification_status`
   * enum, which already includes `'none'` — no separate union member needed for it. */
  async findTeacherProfileStatus(
    userId: string,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<TeacherApplicationRow['status'] | undefined> {
    const rows = await executor
      .select({ status: teacher_profiles.status })
      .from(teacher_profiles)
      .where(eq(teacher_profiles.userId, userId))
      .limit(1);
    return rows[0]?.status;
  }

  /** `user_profiles.status` (the `account_status` enum — `active | suspended | deleted`)
   * for the active-account gate on `apply` (the caller's own status) and `decide` (the
   * targeted application's `userId`, i.e. the applicant's status) — owner ruling,
   * 2026-08-29. `undefined` when the user has no `user_profiles` row at all; the caller
   * treats that the same as "not active" (`!== 'active'`), since a signup without a
   * profile row is not the ordinary case (`create-better-auth.ts`'s signup hook
   * provisions one for every real user — the same reasoning
   * `LeaderboardReadRepository`'s header gives for its own `user_profiles` join). */
  async findAccountStatus(
    userId: string,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<(typeof user_profiles.$inferSelect)['status'] | undefined> {
    const rows = await executor
      .select({ status: user_profiles.status })
      .from(user_profiles)
      .where(eq(user_profiles.userId, userId))
      .limit(1);
    return rows[0]?.status;
  }

  /** `GET /me/teacher-application` — the caller's LATEST application (owner ruling,
   * 2026-08-29), same `createdAt DESC, id DESC` order `listApplications` uses.
   * `undefined` when the caller has never applied — the service reports `404 NOT_FOUND`. */
  async findLatestByUserId(
    userId: string,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<TeacherApplicationRow | undefined> {
    const rows = await executor
      .select()
      .from(teacher_applications)
      .where(eq(teacher_applications.userId, userId))
      .orderBy(desc(teacher_applications.createdAt), desc(teacher_applications.id))
      .limit(1);
    return rows[0];
  }

  /** Throws the raw Postgres error on a conflict — the caller (`TeacherApplicationsService
   * #apply`) catches it and checks `isUniqueViolationOnConstraint` against
   * `ONE_PENDING_APPLICATION_CONSTRAINT`, the same insert-then-catch pattern
   * `AttemptsStartService` uses for `ONE_ACTIVE_ATTEMPT_CONSTRAINT`. */
  async insertApplication(
    input: InsertTeacherApplicationInput,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<TeacherApplicationRow> {
    const rows = await executor
      .insert(teacher_applications)
      .values({
        userId: input.userId,
        motivation: input.motivation,
        credentials: input.credentials,
        subjectIds: input.subjectIds,
      })
      .returning();
    const row = rows[0];
    if (!row) {
      throw new Error('insertApplication: insert returned no row');
    }
    return row;
  }

  async findById(
    id: string,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<TeacherApplicationRow | undefined> {
    const rows = await executor
      .select()
      .from(teacher_applications)
      .where(eq(teacher_applications.id, id))
      .limit(1);
    return rows[0];
  }

  /** `GET /moderation/applications` — filters on `status` when given, else every
   * application; ordered newest-first (`createdAt DESC, id DESC` tie-break) like every
   * other cursor list in this repo (`BadgesRepository#listUserBadges`). A moderator wanting
   * only the pending queue passes `?status=pending` — the contract's `status` filter, not
   * an invented "pending-first" compound sort, keeps the cursor a single monotonic order
   * (design choice, this task — see the module header). */
  async listApplications(
    params: ListTeacherApplicationsParams,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<TeacherApplicationRow[]> {
    const whereParts = [];
    if (params.status !== undefined) {
      whereParts.push(eq(teacher_applications.status, params.status));
    }
    if (params.after !== undefined) {
      const cursorFilter = or(
        lt(teacher_applications.createdAt, params.after.createdAt),
        and(
          eq(teacher_applications.createdAt, params.after.createdAt),
          lt(teacher_applications.id, params.after.id),
        ),
      );
      if (cursorFilter !== undefined) {
        whereParts.push(cursorFilter);
      }
    }

    return executor
      .select()
      .from(teacher_applications)
      .where(whereParts.length > 0 ? and(...whereParts) : undefined)
      .orderBy(desc(teacher_applications.createdAt), desc(teacher_applications.id))
      .limit(params.limit);
  }

  /**
   * `POST /moderation/applications/{id}/decide` — a single conditional `UPDATE ... WHERE
   * status = 'pending'`, not a `SELECT` (or `SELECT ... FOR UPDATE`) followed by a second
   * `UPDATE`: this is the authoritative, race-safe check. Two concurrent decides on the
   * same application can both pass a pre-check read, but only one `UPDATE` can win this
   * `WHERE` clause — the loser gets zero rows back (`undefined`) and the caller
   * (`TeacherApplicationsService#decide`) reports `ALREADY_DECIDED`. `executor` has NO
   * default: this always runs inside the caller's decide transaction, alongside the
   * `user_roles`/`teacher_profiles` writes an `approved` decision also makes. */
  async decide(
    executor: DbExecutor,
    input: DecideTeacherApplicationInput,
  ): Promise<TeacherApplicationRow | undefined> {
    const rows = await executor
      .update(teacher_applications)
      .set({
        status: input.status,
        reviewedBy: input.reviewedBy,
        reviewedAt: input.reviewedAt,
        reason: input.reason,
      })
      .where(and(eq(teacher_applications.id, input.id), eq(teacher_applications.status, 'pending')))
      .returning();
    return rows[0];
  }

  /**
   * `applicant`/`personSummarySchema` — batch `auth_user.name` lookup (`05-API.md` §
   * Moderation "Person summaries", owner finding 2026-09-13), one query per page or per
   * caller, never one per row. Same source `CertificatesRepository.findDisplayName`/
   * `LeaderboardReadRepository`/`ModerationRepository.findDisplayNames` already read for
   * the same purpose. `teacher_applications.user_id` is `references(() => auth_user.id,
   * { onDelete: 'cascade' })` — the application row disappears with its applicant's
   * account — so a returned map missing a requested id is an invariant violation, not an
   * expected gap; callers throw on it.
   */
  async findDisplayNames(userIds: string[]): Promise<Map<string, string>> {
    if (userIds.length === 0) {
      return new Map();
    }
    const rows = await this.dbClient.db
      .select({ id: auth_user.id, name: auth_user.name, email: auth_user.email })
      .from(auth_user)
      .where(inArray(auth_user.id, [...new Set(userIds)]));
    return new Map(rows.map((row) => [row.id, resolveDisplayName(row.name, row.email)]));
  }

  /**
   * `INSERT ... ON CONFLICT (user_id) DO UPDATE` on `teacher_profiles` — created on a
   * user's first approval, updated in place on a later one (there is no realistic later
   * one today, since a verified teacher cannot re-apply, but the upsert is the correct
   * shape regardless of how a row got here). Only `status`/`verified_at`/`verified_by`
   * are set — no other `teacher_profiles` column is copied from the application
   * (`motivation`/`credentials`/`subjectIds` stay application-only), per the task's
   * literal list of fields to write.
   */
  async upsertVerifiedTeacherProfile(
    executor: DbExecutor,
    input: { userId: string; verifiedAt: Date; verifiedBy: string },
  ): Promise<void> {
    await executor
      .insert(teacher_profiles)
      .values({
        userId: input.userId,
        status: 'verified',
        verifiedAt: input.verifiedAt,
        verifiedBy: input.verifiedBy,
      })
      .onConflictDoUpdate({
        target: teacher_profiles.userId,
        set: { status: 'verified', verifiedAt: input.verifiedAt, verifiedBy: input.verifiedBy },
      });
  }
}
