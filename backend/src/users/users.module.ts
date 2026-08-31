import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { MeRolesController } from './me-roles.controller';
import { UsersAccountController } from './users-account.controller';
import { UsersProfilesRepository } from './users-profiles.repository';
import { UsersRolesRepository } from './users-roles.repository';
import { UsersRolesService } from './users-roles.service';
import { UsersSignupProvisioningService } from './users-signup-provisioning.service';

@Module({
  imports: [DbModule, AuditModule],
  controllers: [UsersAccountController, MeRolesController],
  providers: [
    UsersProfilesRepository,
    UsersRolesRepository,
    UsersRolesService,
    UsersSignupProvisioningService,
  ],
  exports: [UsersRolesService, UsersSignupProvisioningService],
})
export class UsersModule {}
