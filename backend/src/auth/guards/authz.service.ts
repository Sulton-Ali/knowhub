import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';

import type { DbClient } from '../../db/client';
import { DRIZZLE } from '../../db/db.constants';
import { teacher_profiles, user_roles } from '../../db/schema/identity.schema';
import type { AuthRoleRequirement } from '../decorators/auth.decorator';

@Injectable()
export class AuthzService {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  async isVerifiedTeacher(userId: string): Promise<boolean> {
    const rows = await this.dbClient.db
      .select({ status: teacher_profiles.status })
      .from(teacher_profiles)
      .where(eq(teacher_profiles.userId, userId))
      .limit(1);
    return rows[0]?.status === 'verified';
  }

  async satisfiesRoleRequirement(userId: string, role: AuthRoleRequirement): Promise<boolean> {
    switch (role) {
      case 'teacher':
        return this.isVerifiedTeacher(userId);
      case 'moderator': {
        const rows = await this.dbClient.db
          .select({ role: user_roles.role })
          .from(user_roles)
          .where(eq(user_roles.userId, userId));
        return rows.some((row) => row.role === 'moderator' || row.role === 'super_admin');
      }
      case 'super_admin': {
        const rows = await this.dbClient.db
          .select({ role: user_roles.role })
          .from(user_roles)
          .where(and(eq(user_roles.userId, userId), eq(user_roles.role, 'super_admin')))
          .limit(1);
        return rows.length > 0;
      }
      default: {
        const _exhaustive: never = role;
        return _exhaustive;
      }
    }
  }
}
