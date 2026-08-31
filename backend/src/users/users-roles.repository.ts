import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';

import type { DbClient } from '../db/client';
import type { DbExecutor } from '../audit/audit.repository';
import { DRIZZLE } from '../db/db.constants';
import { teacher_profiles, user_roles } from '../db/schema/identity.schema';

export type UserRoleRow = typeof user_roles.$inferSelect;
export type TeacherProfileRow = typeof teacher_profiles.$inferSelect;

@Injectable()
export class UsersRolesRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  async findRole(
    userId: string,
    role: UserRoleRow['role'],
    executor: DbExecutor = this.dbClient.db,
  ): Promise<UserRoleRow | undefined> {
    const rows = await executor
      .select()
      .from(user_roles)
      .where(and(eq(user_roles.userId, userId), eq(user_roles.role, role)))
      .limit(1);
    return rows[0];
  }

  async insertRole(
    input: {
      userId: string;
      role: UserRoleRow['role'];
      grantedBy: string;
    },
    executor: DbExecutor = this.dbClient.db,
  ): Promise<UserRoleRow> {
    const rows = await executor
      .insert(user_roles)
      .values({
        userId: input.userId,
        role: input.role,
        grantedBy: input.grantedBy,
      })
      .returning();
    const row = rows[0];
    if (!row) {
      throw new Error('Failed to insert user role');
    }
    return row;
  }

  /**
   * All `user_roles` rows for one user — `GET /me/roles` (`UsersRolesService.listRoles`).
   * No ordering pinned: the endpoint returns the values only (`meRolesResponseSchema`),
   * not the rows, so callers don't observe row order.
   */
  async listRolesByUser(
    userId: string,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<UserRoleRow[]> {
    return executor.select().from(user_roles).where(eq(user_roles.userId, userId));
  }

  async deleteRole(
    userId: string,
    role: UserRoleRow['role'],
    executor: DbExecutor = this.dbClient.db,
  ): Promise<UserRoleRow | undefined> {
    const rows = await executor
      .delete(user_roles)
      .where(and(eq(user_roles.userId, userId), eq(user_roles.role, role)))
      .returning();
    return rows[0];
  }

  /** Locks every `super_admin` row `FOR UPDATE` and returns them. Used by
   * `UsersRolesService.revokeRole`'s last-super-admin guard — MUST run inside the same
   * transaction as the delete it guards. Locking the whole role, not just the row for
   * the target user, is what the guard needs: it is what makes two concurrent revokes of
   * TWO DIFFERENT super_admins serialise against each other. Whichever transaction gets
   * here first holds every `super_admin` row until it commits or rolls back; the second
   * transaction blocks on the same `FOR UPDATE`, and once unblocked re-reads the table as
   * it now stands post-commit (READ COMMITTED re-fetches the latest committed version of
   * a row it was blocked on) — so it sees the first transaction's delete and can count
   * correctly, rather than deciding from a stale snapshot taken before that delete. */
  async lockSuperAdminRoles(executor: DbExecutor): Promise<UserRoleRow[]> {
    return executor
      .select()
      .from(user_roles)
      .where(eq(user_roles.role, 'super_admin'))
      .for('update');
  }

  /** Un-verifies a teacher profile — used by `UsersRolesService.revokeRole` when the
   * revoked role is `teacher` (owner ruling, 2026-08-29): `@Auth('teacher')`
   * (`AuthzService.isVerifiedTeacher`) gates purely on `teacher_profiles.status`, never
   * on `user_roles`, so revoking the role alone leaves the capability intact unless this
   * also runs, in the SAME transaction as the `user_roles` delete. Only touches a row
   * that is currently `verified` — a user with no profile, or a profile that was never
   * verified, is untouched (idempotent no-op, same posture as the role delete itself).
   * Sets `status: 'none'`, not `'rejected'` (owner ruling, 2026-08-29): `'rejected'` means
   * a `teacher_applications` row was refused, and a demotion is not a refusal — `'none'`
   * is the same value a profile starts at before ever applying, which is what a demoted
   * profile now is again. Returns the row when it demoted one, `undefined` otherwise, so
   * the caller knows whether to reflect the demotion in the endpoint-level audit trail. */
  async unverifyTeacherProfile(
    userId: string,
    executor: DbExecutor,
  ): Promise<TeacherProfileRow | undefined> {
    const rows = await executor
      .update(teacher_profiles)
      .set({ status: 'none', verifiedAt: null, verifiedBy: null })
      .where(and(eq(teacher_profiles.userId, userId), eq(teacher_profiles.status, 'verified')))
      .returning();
    return rows[0];
  }
}
