import { Inject, Injectable } from '@nestjs/common';

import type { DbClient } from '../db/client';
import type { DbExecutor } from '../audit/audit.repository';
import { DRIZZLE } from '../db/db.constants';
import { user_profiles } from '../db/schema/identity.schema';

export type InsertUserProfileInput = {
  userId: string;
  firstName: string;
  lastName: string;
  dateOfBirth?: string;
  locale: (typeof user_profiles.$inferInsert)['locale'];
};

@Injectable()
export class UsersProfilesRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  async insertProfile(
    input: InsertUserProfileInput,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<typeof user_profiles.$inferSelect> {
    const rows = await executor
      .insert(user_profiles)
      .values({
        userId: input.userId,
        firstName: input.firstName,
        lastName: input.lastName,
        dateOfBirth: input.dateOfBirth,
        locale: input.locale,
      })
      .returning();

    const row = rows[0];
    if (!row) {
      throw new Error('Failed to insert user profile');
    }
    return row;
  }
}
