import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, exists, ilike, inArray, lt, or, sql, type SQL } from 'drizzle-orm';

import type { AccountStatus, UserRole } from '@knowhub/contracts';

import { auth_user } from '../db/schema/auth.schema';
import { user_profiles, user_roles } from '../db/schema/identity.schema';
import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';

/** `GET /admin/users` row before its `roles` array is merged in by the service —
 * `auth_user` (better-auth, read-only per ADR-003) INNER JOIN `user_profiles`. Every
 * `auth_user` gets a `user_profiles` row via `UsersSignupProvisioningService`, so INNER,
 * not LEFT — a user with no profile is not a KnowHub user this list can show.
 *
 * That provisioning does NOT run in the same transaction as the `auth_user` insert —
 * better-auth commits its own row first and calls `signupProvisioning.provisionOnSignup`
 * from an AFTER hook, in a separate transaction. If that second transaction fails or is
 * still in flight, the `auth_user` row exists with no matching `user_profiles` row yet;
 * the INNER JOIN makes such a user invisible here rather than surfaced with nulls —
 * fails closed, not open. Left as a backlog item, not fixed by this task: whether that
 * should instead be a LEFT JOIN (or a reconciliation job) is a product/ops question this
 * comment intentionally does not settle. */
export type AdminUserBaseRow = {
  userId: string;
  email: string;
  name: string;
  firstName: string;
  lastName: string;
  status: AccountStatus;
  createdAt: Date;
};

export type ListAdminUsersParams = {
  role?: UserRole;
  status?: AccountStatus;
  q?: string;
  /** Row count to fetch — callers pass `limit + 1` to detect `hasMore`, same convention
   * as every other cursor list in this repo. */
  limit: number;
  after?: { createdAt: Date; userId: string };
};

const baseColumns = {
  userId: auth_user.id,
  email: auth_user.email,
  name: auth_user.name,
  firstName: user_profiles.firstName,
  lastName: user_profiles.lastName,
  status: user_profiles.status,
  createdAt: auth_user.createdAt,
};

@Injectable()
export class AdminUsersRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  async listUsers(params: ListAdminUsersParams): Promise<AdminUserBaseRow[]> {
    const filters: SQL[] = [];

    if (params.status !== undefined) {
      filters.push(eq(user_profiles.status, params.status));
    }
    if (params.role !== undefined) {
      filters.push(
        exists(
          this.dbClient.db
            .select({ one: sql`1` })
            .from(user_roles)
            .where(and(eq(user_roles.userId, auth_user.id), eq(user_roles.role, params.role))),
        ),
      );
    }
    if (params.q !== undefined && params.q.trim().length > 0) {
      const needle = params.q
        .trim()
        .replaceAll('\\', '\\\\')
        .replaceAll('%', '\\%')
        .replaceAll('_', '\\_');
      const qFilter = or(
        ilike(auth_user.name, `%${needle}%`),
        ilike(auth_user.email, `%${needle}%`),
        ilike(user_profiles.firstName, `%${needle}%`),
        ilike(user_profiles.lastName, `%${needle}%`),
      );
      if (qFilter !== undefined) {
        filters.push(qFilter);
      }
    }
    if (params.after !== undefined) {
      const cursorFilter = or(
        lt(auth_user.createdAt, params.after.createdAt),
        and(eq(auth_user.createdAt, params.after.createdAt), lt(auth_user.id, params.after.userId)),
      );
      if (cursorFilter !== undefined) {
        filters.push(cursorFilter);
      }
    }

    return this.dbClient.db
      .select(baseColumns)
      .from(auth_user)
      .innerJoin(user_profiles, eq(user_profiles.userId, auth_user.id))
      .where(filters.length > 0 ? and(...filters) : undefined)
      .orderBy(desc(auth_user.createdAt), desc(auth_user.id))
      .limit(params.limit);
  }

  async findBaseUserById(userId: string): Promise<AdminUserBaseRow | undefined> {
    const [row] = await this.dbClient.db
      .select(baseColumns)
      .from(auth_user)
      .innerJoin(user_profiles, eq(user_profiles.userId, auth_user.id))
      .where(eq(auth_user.id, userId))
      .limit(1);
    return row;
  }

  async listRolesForUserIds(userIds: string[]): Promise<{ userId: string; role: UserRole }[]> {
    if (userIds.length === 0) {
      return [];
    }
    return this.dbClient.db
      .select({ userId: user_roles.userId, role: user_roles.role })
      .from(user_roles)
      .where(inArray(user_roles.userId, userIds));
  }

  async listRolesForUserId(userId: string): Promise<UserRole[]> {
    const rows = await this.listRolesForUserIds([userId]);
    return rows.map((row) => row.role);
  }
}
