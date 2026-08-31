import { Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';

import { ErrorCode } from '@knowhub/contracts';

import { AuditService } from '../audit/audit.service';
import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import type { DbExecutor } from '../audit/audit.repository';
import type { UserRoleRow } from './users-roles.repository';
import { UsersRolesRepository } from './users-roles.repository';
import { throwUsersDomainError } from './users-domain.error';

export type GrantRoleInput = {
  targetUserId: string;
  role: UserRoleRow['role'];
  actorId: string;
  req?: Pick<Request, 'ip' | 'ips' | 'knowHubUserId'>;
};

export type RevokeRoleInput = {
  targetUserId: string;
  role: UserRoleRow['role'];
  actorId: string;
  /** `auditAfterExtra` is settable here (not just readable) so this method can flag a
   * side effect — the teacher-profile demotion below — that the endpoint's own response
   * body does not describe; `AuditInterceptor` merges it into the endpoint-level
   * `@Audited` row's `after`. */
  req?: Pick<Request, 'ip' | 'ips' | 'knowHubUserId' | 'auditAfterExtra'>;
};

@Injectable()
export class UsersRolesService {
  constructor(
    @Inject(DRIZZLE) private readonly dbClient: DbClient,
    private readonly repository: UsersRolesRepository,
    private readonly audit: AuditService,
  ) {}

  /**
   * `GET /me/roles` — the caller's own role values, read-only, no audit write (reads
   * never audit in this module; only `grantRole`/`revokeRole` do). Empty array, not an
   * error, for a user who holds no rows — same posture `revokeRole`'s idempotent no-op
   * already takes on an absent row.
   */
  async listRoles(userId: string): Promise<UserRoleRow['role'][]> {
    const rows = await this.repository.listRolesByUser(userId);
    return rows.map((row) => row.role);
  }

  async grantRole(input: GrantRoleInput): Promise<UserRoleRow> {
    return this.dbClient.db.transaction(async (tx) => this.grantRoleInTransaction(input, tx));
  }

  /** Grants a role and writes audit when participating in a caller-managed transaction. */
  async grantRoleInTransaction(input: GrantRoleInput, executor: DbExecutor): Promise<UserRoleRow> {
    const existing = await this.repository.findRole(input.targetUserId, input.role, executor);
    if (existing) {
      return existing;
    }

    const row = await this.repository.insertRole(
      {
        userId: input.targetUserId,
        role: input.role,
        grantedBy: input.actorId,
      },
      executor,
    );

    const auditPayload = {
      action: 'role.granted',
      targetType: 'user',
      targetId: input.targetUserId,
      after: { role: input.role, grantedBy: input.actorId },
    } as const;

    if (input.req) {
      await this.audit.writeFromRequest(input.req, auditPayload, executor);
    } else {
      await this.audit.write(
        {
          actorId: input.actorId,
          ...auditPayload,
        },
        executor,
      );
    }

    return row;
  }

  /**
   * Revokes a role. When `role` is `super_admin`, this is race-free against a
   * CONCURRENT revoke of a DIFFERENT super_admin (owner ruling, 2026-08-29): before the
   * delete, `lockSuperAdminRoles` locks every `super_admin` row `FOR UPDATE` and this
   * checks, from that locked read, whether the target is the only one left. Two
   * concurrent calls revoking two DIFFERENT super_admins' roles serialise on that lock —
   * whichever transaction commits first removes its target; the second re-reads the
   * (now smaller) locked set and, if its own target is the only one left, is rejected
   * with `CANNOT_REMOVE_LAST_SUPER_ADMIN` instead of leaving zero. Exactly one of two
   * concurrent mutual revokes wins; the other never gets a chance to write.
   *
   * For every other role, this is unchanged: no lock, no guard, same as before this
   * ruling — `UsersSignupProvisioningService` never calls `revokeRole` at all, and the
   * only caller today is `AdminUsersService.revokeRole`.
   *
   * When `role` is `teacher` AND the delete actually removes a row (not the idempotent
   * no-op), this also un-verifies the teacher profile, in the SAME transaction (owner
   * ruling, 2026-08-29): `AuthzService.isVerifiedTeacher` — what `@Auth('teacher')`
   * actually checks — reads `teacher_profiles.status`, never `user_roles`, so without
   * this, revoking the role changes nothing a teacher can do. Only a currently-`verified`
   * profile is touched (`unverifyTeacherProfile`'s own guard); revoking `teacher` from a
   * user with no profile, or one that was never verified, touches nothing.
   */
  async revokeRole(input: RevokeRoleInput): Promise<UserRoleRow | undefined> {
    return this.dbClient.db.transaction(async (tx) => {
      if (input.role === 'super_admin') {
        const superAdmins = await this.repository.lockSuperAdminRoles(tx);
        const targetHoldsIt = superAdmins.some((row) => row.userId === input.targetUserId);
        if (targetHoldsIt && superAdmins.length === 1) {
          throwUsersDomainError(ErrorCode.CANNOT_REMOVE_LAST_SUPER_ADMIN);
        }
      }

      const removed = await this.repository.deleteRole(input.targetUserId, input.role, tx);
      if (!removed) {
        return undefined;
      }

      if (input.role === 'teacher') {
        const demoted = await this.repository.unverifyTeacherProfile(input.targetUserId, tx);
        if (demoted && input.req) {
          input.req.auditAfterExtra = { teacherProfileStatus: demoted.status };
        }
      }

      const auditPayload = {
        action: 'role.revoked',
        targetType: 'user',
        targetId: input.targetUserId,
        before: { role: input.role, grantedBy: removed.grantedBy },
      } as const;

      if (input.req) {
        await this.audit.writeFromRequest(input.req, auditPayload, tx);
      } else {
        await this.audit.write(
          {
            actorId: input.actorId,
            ...auditPayload,
          },
          tx,
        );
      }

      return removed;
    });
  }
}
