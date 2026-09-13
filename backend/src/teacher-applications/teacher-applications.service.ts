import { Inject, Injectable, Logger } from '@nestjs/common';

import {
  ErrorCode,
  type ApplyTeacherRequest,
  type DecideTeacherApplicationRequest,
  type PersonSummary,
  type TeacherApplication,
  type TeacherApplicationsQuery,
} from '@knowhub/contracts';

import { NotificationsProducer } from '../notifications/notifications-producer.service';
import { UsersRolesService } from '../users/users-roles.service';
import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import {
  buildCursorPage,
  clampCursorLimit,
  decodeCursor,
  type CursorPageResult,
} from '../http/cursor-pagination';
import { throwTeacherApplicationsDomainError } from './teacher-applications-domain.error';
import {
  ONE_PENDING_APPLICATION_CONSTRAINT,
  TeacherApplicationsRepository,
  type ListTeacherApplicationsCursor,
  type TeacherApplicationRow,
} from './teacher-applications.repository';

function mapRow(row: TeacherApplicationRow, applicant: PersonSummary): TeacherApplication {
  return {
    id: row.id,
    userId: row.userId,
    applicant,
    motivation: row.motivation,
    credentials: row.credentials,
    subjectIds: row.subjectIds,
    status: row.status as TeacherApplication['status'],
    reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * `POST /me/teacher-application`, `GET /moderation/applications`,
 * `POST /moderation/applications/{id}/decide` (docs/05-API.md § Moderation (admin panel),
 * `docs/04-DATA-MODEL.md` § 3 — `teacher_applications`/`teacher_profiles`).
 *
 * **"Already verified" reapply.** `teacher_applications`' `one_pending_application`
 * partial unique index only blocks a SECOND *pending* row; it does nothing to stop an
 * already-`verified` teacher from filing a brand-new application (their old one is
 * `verified`, not `pending`). `apply` below adds its own pre-check —
 * `teacher_profiles.status === 'verified'` — and reports `409 TEACHER_ALREADY_VERIFIED`
 * (docs/05-API.md § Error code catalogue).
 *
 * **Role grant reuse.** `decide`'s `approved` branch calls
 * `UsersRolesService#grantRoleInTransaction` — the SAME method `POST
 * /admin/users/{id}/roles` already uses (`users-roles.service.ts`) — inside this class's
 * own transaction, rather than duplicating a `user_roles` write here. That method is
 * already idempotent (`findRole` first; a existing row returns as-is, no second insert, no
 * error) and already writes its own `role.granted` audit row, so this class does not
 * duplicate either concern; the `@Audited({ action: 'teacher.verified' })` decorator on
 * the controller (docs/04-DATA-MODEL.md § "action ... teacher.verified…" example) writes a
 * SECOND, higher-level audit row for the decide action itself.
 *
 * **Notification timing — collect, never throw.** `decide` calls the notification producer
 * strictly AFTER its transaction has committed (the same posture
 * `AttemptsPostGradingService`'s header documents for badges/certificates): a transient
 * notification-insert failure must never turn an already-committed decision into a `500`,
 * so it is logged and swallowed, never rethrown. The moderator's response reflects the
 * decision either way; a lost notification has no durable-state recovery path today (out
 * of this task's scope — flagged, not fixed).
 */
@Injectable()
export class TeacherApplicationsService {
  private readonly logger = new Logger(TeacherApplicationsService.name);

  constructor(
    @Inject(DRIZZLE) private readonly dbClient: DbClient,
    private readonly repository: TeacherApplicationsRepository,
    private readonly usersRoles: UsersRolesService,
    private readonly notifications: NotificationsProducer,
  ) {}

  /**
   * `applicant`/`personSummarySchema` for one user (`05-API.md` § Moderation "Person
   * summaries", owner finding 2026-09-13) — the single-id case of
   * `TeacherApplicationsRepository.findDisplayNames`, used by `apply`/
   * `getMyLatestApplication`/`decide` below (`list` batches across a whole page instead).
   * Throws when the id has no `auth_user` row — see that method's own comment for why this
   * is unreachable in practice (`teacher_applications.user_id` cascades on `auth_user`
   * deletion).
   */
  private async loadApplicant(userId: string): Promise<PersonSummary> {
    const displayName = (await this.repository.findDisplayNames([userId])).get(userId);
    if (displayName === undefined) {
      throw new Error(`teacher_application_applicant_missing userId=${userId}`);
    }
    return { id: userId, displayName };
  }

  /** `POST /me/teacher-application` — any authenticated user, no `teacher`/`moderator`
   * gate (the bar's "a student applies to teach" first step). The active-account gate
   * (owner ruling, 2026-08-29) runs FIRST, before the "already verified" check: a
   * suspended or soft-deleted account cannot meaningfully apply at all, regardless of
   * its `teacher_profiles.status`. */
  async apply(userId: string, input: ApplyTeacherRequest): Promise<TeacherApplication> {
    const accountStatus = await this.repository.findAccountStatus(userId);
    if (accountStatus !== 'active') {
      throwTeacherApplicationsDomainError(ErrorCode.ACCOUNT_NOT_ACTIVE);
    }

    const profileStatus = await this.repository.findTeacherProfileStatus(userId);
    if (profileStatus === 'verified') {
      throwTeacherApplicationsDomainError(ErrorCode.TEACHER_ALREADY_VERIFIED);
    }

    try {
      const row = await this.repository.insertApplication({
        userId,
        motivation: input.motivation,
        credentials: input.credentials,
        subjectIds: input.subjectIds,
      });
      return mapRow(row, await this.loadApplicant(userId));
    } catch (error) {
      if (
        this.repository.isUniqueViolationOnConstraint(error, ONE_PENDING_APPLICATION_CONSTRAINT)
      ) {
        throwTeacherApplicationsDomainError(ErrorCode.TEACHER_APPLICATION_ALREADY_PENDING);
      }
      throw error;
    }
  }

  /** `GET /me/teacher-application` — the caller's LATEST application (owner ruling,
   * 2026-08-29). Self-scoped by construction: `findLatestByUserId` filters on `userId`,
   * so one caller's application is never reachable through another caller's session.
   * `404 NOT_FOUND` when the caller has never applied. */
  async getMyLatestApplication(userId: string): Promise<TeacherApplication> {
    const row = await this.repository.findLatestByUserId(userId);
    if (!row) {
      throwTeacherApplicationsDomainError(ErrorCode.NOT_FOUND);
    }
    return mapRow(row, await this.loadApplicant(userId));
  }

  private decodeListCursor(cursor: string): ListTeacherApplicationsCursor {
    const payload = decodeCursor(cursor);
    const createdAtRaw = payload['createdAt'];
    const idRaw = payload['id'];
    if (typeof createdAtRaw !== 'string' || typeof idRaw !== 'string') {
      throwTeacherApplicationsDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    const createdAt = new Date(createdAtRaw);
    if (Number.isNaN(createdAt.getTime())) {
      throwTeacherApplicationsDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    return { createdAt, id: idRaw };
  }

  /** `GET /moderation/applications` — moderator, cursor pagination, optional `status`
   * filter (see this class's header for why "filterable" rather than an invented
   * "pending-first" compound sort). */
  async list(query: TeacherApplicationsQuery): Promise<CursorPageResult<TeacherApplication>> {
    const limit = clampCursorLimit(query.limit);

    let after: ListTeacherApplicationsCursor | undefined;
    if (query.cursor !== undefined && query.cursor.trim().length > 0) {
      after = this.decodeListCursor(query.cursor);
    }

    const rows = await this.repository.listApplications({
      status: query.status,
      limit: limit + 1,
      after,
    });

    // One batch lookup for the whole page, not one per row (`05-API.md` § Moderation
    // "Person summaries", owner finding 2026-09-13).
    const displayNames = await this.repository.findDisplayNames(rows.map((row) => row.userId));

    return buildCursorPage({
      items: rows.map((row) => {
        const displayName = displayNames.get(row.userId);
        if (displayName === undefined) {
          throw new Error(`teacher_applications_list_applicant_missing userId=${row.userId}`);
        }
        return mapRow(row, { id: row.userId, displayName });
      }),
      limit,
      toCursorPayload: (item) => ({ createdAt: item.createdAt, id: item.id }),
    });
  }

  /** `POST /moderation/applications/{id}/decide` — moderator. One transaction: the
   * guarded `UPDATE ... WHERE status = 'pending'` (the authoritative `ALREADY_DECIDED`
   * check, see `TeacherApplicationsRepository#decide`'s own comment) plus, on approval, the
   * `user_roles` grant and the `teacher_profiles` upsert.
   *
   * **Active-account gate on the applicant** (owner ruling, 2026-08-29). Checked AFTER
   * `ALREADY_DECIDED` — a decision already made is the more specific problem — but still
   * BEFORE the transaction: a suspended or soft-deleted applicant cannot be decided on
   * either way (`approved` or `rejected`), so this fails fast the same way the
   * `ALREADY_DECIDED` pre-check above does, rather than opening a transaction that would
   * only roll back. */
  async decide(
    id: string,
    moderatorId: string,
    body: DecideTeacherApplicationRequest,
  ): Promise<TeacherApplication> {
    const existing = await this.repository.findById(id);
    if (!existing) {
      throwTeacherApplicationsDomainError(ErrorCode.NOT_FOUND);
    }
    // Self-moderation ban (`05-API.md` § Moderation (admin panel), owner ruling
    // 2026-08-30) — checked here, right after the application is loaded, before the
    // `ALREADY_DECIDED` status gate below (same "identity check before state check"
    // ordering the two `super_admin` revoke rules already use, `05-API.md` § Role
    // management): an identity-based rule is checked before a state-based one, so this
    // also fires ahead of `ALREADY_DECIDED` on an already-decided application. It runs
    // OUTSIDE `decide()`'s transaction: `existing.userId` comes from `teacher_applications
    // .user_id`, set once at row creation (`apply`'s `insertApplication`) and never
    // updated by any write path afterwards — `TeacherApplicationsRepository#decide`'s own
    // `UPDATE` only sets `status`/`reviewed_by`/`reviewed_at`/`reason` — so there is no
    // concurrent-applicant race this pre-transaction read could miss.
    if (existing.userId === moderatorId) {
      throwTeacherApplicationsDomainError(ErrorCode.SELF_MODERATION_FORBIDDEN);
    }
    if (existing.status !== 'pending') {
      // Fast-fail pre-check, mirroring `BadgesService#awardBadgeManually`'s pattern — the
      // transaction's own guarded `UPDATE` below is the authoritative, race-safe check;
      // this only avoids opening a transaction for the obviously-already-decided case.
      throwTeacherApplicationsDomainError(ErrorCode.ALREADY_DECIDED);
    }

    const applicantStatus = await this.repository.findAccountStatus(existing.userId);
    if (applicantStatus !== 'active') {
      throwTeacherApplicationsDomainError(ErrorCode.TEACHER_APPLICANT_NOT_ACTIVE);
    }

    const now = new Date();
    const decided = await this.dbClient.db.transaction(async (tx) => {
      const row = await this.repository.decide(tx, {
        id,
        status: body.decision === 'approved' ? 'verified' : 'rejected',
        reviewedBy: moderatorId,
        reviewedAt: now,
        reason: body.decision === 'rejected' ? body.reason : null,
      });
      if (!row) {
        throwTeacherApplicationsDomainError(ErrorCode.ALREADY_DECIDED);
      }

      if (body.decision === 'approved') {
        await this.usersRoles.grantRoleInTransaction(
          { targetUserId: row.userId, role: 'teacher', actorId: moderatorId },
          tx,
        );
        await this.repository.upsertVerifiedTeacherProfile(tx, {
          userId: row.userId,
          verifiedAt: now,
          verifiedBy: moderatorId,
        });
      }

      return row;
    });

    await this.notifyApplicant(decided, body.decision);

    return mapRow(decided, await this.loadApplicant(decided.userId));
  }

  /** Guarded — this class's header ("Notification timing — collect, never throw"). */
  private async notifyApplicant(
    application: TeacherApplicationRow,
    decision: DecideTeacherApplicationRequest['decision'],
  ): Promise<void> {
    try {
      await this.notifications.create({
        userId: application.userId,
        type: decision === 'approved' ? 'application.approved' : 'application.rejected',
        payload: { applicationId: application.id },
      });
    } catch (error) {
      this.logger.error(
        `teacher_applications_decide_notify_failed applicationId=${application.id} error=${errorMessage(error)}`,
      );
    }
  }
}
