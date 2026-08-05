import { Inject, Injectable } from '@nestjs/common';

import type { SignupProfileFields } from '../auth/auth-signup-context';
import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { UsersProfilesRepository } from './users-profiles.repository';
import { UsersRolesRepository } from './users-roles.repository';

export type ProvisionSignupUserInput = SignupProfileFields & {
  userId: string;
};

@Injectable()
export class UsersSignupProvisioningService {
  constructor(
    @Inject(DRIZZLE) private readonly dbClient: DbClient,
    private readonly profilesRepository: UsersProfilesRepository,
    private readonly rolesRepository: UsersRolesRepository,
  ) {}

  async provisionOnSignup(input: ProvisionSignupUserInput): Promise<void> {
    await this.dbClient.db.transaction(async (tx) => {
      await this.profilesRepository.insertProfile(
        {
          userId: input.userId,
          firstName: input.firstName,
          lastName: input.lastName,
          dateOfBirth: input.dateOfBirth,
          locale: input.locale,
        },
        tx,
      );

      const existingStudent = await this.rolesRepository.findRole(input.userId, 'student', tx);
      if (!existingStudent) {
        await this.rolesRepository.insertRole(
          {
            userId: input.userId,
            role: 'student',
            grantedBy: input.userId,
          },
          tx,
        );
      }
    });
  }
}
