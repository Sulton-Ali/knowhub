import { Injectable } from '@nestjs/common';
import type { Request } from 'express';

import {
  ErrorCode,
  adminUserSchema,
  type AdminUser,
  type AdminUsersQuery,
  type UserRole,
} from '@knowhub/contracts';

import {
  buildCursorPage,
  clampCursorLimit,
  decodeCursor,
  type CursorPageResult,
} from '../http/cursor-pagination';
import { UsersRolesService } from '../users/users-roles.service';
import { throwAdminDomainError } from './admin-domain.error';
import { AdminUsersRepository, type AdminUserBaseRow } from './admin-users.repository';

type ListAdminUsersCursor = { createdAt: Date; userId: string };

function mapAdminUser(row: AdminUserBaseRow, roles: string[]): AdminUser {
  return adminUserSchema.parse({
    id: row.userId,
    email: row.email,
    name: row.name,
    firstName: row.firstName,
    lastName: row.lastName,
    status: row.status,
    roles,
    createdAt: row.createdAt.toISOString(),
  });
}

/**
 * `GET /admin/users` · `POST /admin/users/{id}/roles` · `DELETE
 * /admin/users/{id}/roles` (docs/05-API.md § Moderation (admin panel), super_admin —
 * `AdminUsersController` enforces the role).
 *
 * Role mutation itself is `UsersRolesService.grantRole`/`.revokeRole` — the same
 * transactional, idempotent path `UsersSignupProvisioningService` uses to grant the
 * `student` role at signup, which already satisfies `04-DATA-MODEL.md` § 1's "every
 * insert or delete [to `user_roles`] writes an `audit_log` row — no exceptions" for ANY
 * caller. This service does not duplicate that write or that idempotency check.
 *
 * What it adds on top, endpoint-scoped: the `CANNOT_REVOKE_OWN_SUPER_ADMIN` self-lockout
 * guard (checked before any write), and a SECOND, admin-surface-specific audit row
 * (`admin.role.grant`/`admin.role.revoke`, via `@Audited` on the controller) carrying the
 * full role SET before and after — the low-level `role.granted`/`role.revoked` row from
 * `UsersRolesService` only carries the single role that changed. Two rows per action:
 * one is the doc's own worked example (`04-DATA-MODEL.md` § 9's `audit_log.action`
 * comment names `role.granted` literally) and fires for every caller of role mutation,
 * admin or not; the other is this endpoint's own request-level trail.
 */
@Injectable()
export class AdminUsersService {
  constructor(
    private readonly repository: AdminUsersRepository,
    private readonly rolesService: UsersRolesService,
  ) {}

  private decodeListCursor(cursor: string): ListAdminUsersCursor {
    const payload = decodeCursor(cursor);
    const createdAtRaw = payload['createdAt'];
    const userIdRaw = payload['userId'];
    if (typeof createdAtRaw !== 'string' || typeof userIdRaw !== 'string') {
      throwAdminDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    const createdAt = new Date(createdAtRaw);
    if (Number.isNaN(createdAt.getTime())) {
      throwAdminDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    return { createdAt, userId: userIdRaw };
  }

  async listUsers(query: AdminUsersQuery): Promise<CursorPageResult<AdminUser>> {
    const limit = clampCursorLimit(query.limit);

    let after: ListAdminUsersCursor | undefined;
    if (query.cursor !== undefined && query.cursor.trim().length > 0) {
      after = this.decodeListCursor(query.cursor);
    }

    const rows = await this.repository.listUsers({
      role: query.role,
      status: query.status,
      q: query.q,
      limit: limit + 1,
      after,
    });

    const roleRows = await this.repository.listRolesForUserIds(rows.map((row) => row.userId));
    const rolesByUser = new Map<string, string[]>();
    for (const roleRow of roleRows) {
      const list = rolesByUser.get(roleRow.userId) ?? [];
      list.push(roleRow.role);
      rolesByUser.set(roleRow.userId, list);
    }

    const rowsByUserId = new Map(rows.map((row) => [row.userId, row]));

    return buildCursorPage({
      items: rows.map((row) => mapAdminUser(row, rolesByUser.get(row.userId) ?? [])),
      limit,
      toCursorPayload: (item) => {
        const row = rowsByUserId.get(item.id);
        if (row === undefined) {
          throw new Error('admin/users cursor row missing');
        }
        return { createdAt: row.createdAt.toISOString(), userId: item.id };
      },
    });
  }

  /** `POST /admin/users/{id}/roles`. Idempotent — granting a role the target already
   * holds is a no-op (`UsersRolesService.grantRole`'s own `findRole` guard); the
   * response, and the `after` half of the endpoint-level audit row, reflect the target's
   * CURRENT role set either way. */
  async grantRole(
    req: Request,
    actorId: string,
    targetUserId: string,
    role: UserRole,
  ): Promise<AdminUser> {
    const target = await this.repository.findBaseUserById(targetUserId);
    if (target === undefined) {
      throwAdminDomainError(ErrorCode.NOT_FOUND);
    }

    const rolesBefore = await this.repository.listRolesForUserId(targetUserId);
    // Known limit: this "before" role-set is read outside the mutation transaction.
    // Under concurrent admin calls on the same target, a second mutation's before-set
    // may be stale; the low-level role.granted/role.revoked rows (same-transaction)
    // remain the precise per-mutation record.
    req.auditBefore = { roles: rolesBefore };

    await this.rolesService.grantRole({ targetUserId, role, actorId, req });

    const rolesAfter = await this.repository.listRolesForUserId(targetUserId);
    return mapAdminUser(target, rolesAfter);
  }

  /** `DELETE /admin/users/{id}/roles?role=`. Idempotent — revoking a role the target does
   * not hold is a no-op, not a `404`. `CANNOT_REVOKE_OWN_SUPER_ADMIN` is checked BEFORE
   * any write: a super_admin may not revoke their own `super_admin` role (owner ruling,
   * 2026-08-29). A SECOND guard, `CANNOT_REMOVE_LAST_SUPER_ADMIN` (owner ruling,
   * 2026-08-29), lives one layer down in `UsersRolesService.revokeRole` itself, not
   * here — it blocks revoking `super_admin` from ANY user, self or not, when they are
   * the platform's only super_admin. Only a `super_admin` revoke that clears BOTH guards
   * (not self, and not the last one) succeeds; the caller's own non-`super_admin` roles,
   * and any role revoked from a different user while another super_admin remains, are
   * unaffected by either. */
  async revokeRole(
    req: Request,
    actorId: string,
    targetUserId: string,
    role: UserRole,
  ): Promise<AdminUser> {
    const target = await this.repository.findBaseUserById(targetUserId);
    if (target === undefined) {
      throwAdminDomainError(ErrorCode.NOT_FOUND);
    }

    if (role === 'super_admin' && targetUserId === actorId) {
      throwAdminDomainError(ErrorCode.CANNOT_REVOKE_OWN_SUPER_ADMIN);
    }

    const rolesBefore = await this.repository.listRolesForUserId(targetUserId);
    // Known limit: this "before" role-set is read outside the mutation transaction.
    // Under concurrent admin calls on the same target, a second mutation's before-set
    // may be stale; the low-level role.granted/role.revoked rows (same-transaction)
    // remain the precise per-mutation record.
    req.auditBefore = { roles: rolesBefore };

    await this.rolesService.revokeRole({ targetUserId, role, actorId, req });

    const rolesAfter = await this.repository.listRolesForUserId(targetUserId);
    return mapAdminUser(target, rolesAfter);
  }
}
