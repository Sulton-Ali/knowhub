import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { user_roles } from '../db/schema/identity.schema';

export type UserRoleRow = typeof user_roles.$inferSelect;

@Injectable()
export class UsersRolesRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  async findRole(userId: string, role: UserRoleRow['role']): Promise<UserRoleRow | undefined> {
    const rows = await this.dbClient.db
      .select()
      .from(user_roles)
      .where(and(eq(user_roles.userId, userId), eq(user_roles.role, role)))
      .limit(1);
    return rows[0];
  }

  async insertRole(input: {
    userId: string;
    role: UserRoleRow['role'];
    grantedBy: string;
  }): Promise<UserRoleRow> {
    const rows = await this.dbClient.db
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

  async deleteRole(userId: string, role: UserRoleRow['role']): Promise<UserRoleRow | undefined> {
    const rows = await this.dbClient.db
      .delete(user_roles)
      .where(and(eq(user_roles.userId, userId), eq(user_roles.role, role)))
      .returning();
    return rows[0];
  }
}
