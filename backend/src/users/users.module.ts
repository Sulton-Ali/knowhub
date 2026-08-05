import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { UsersRolesRepository } from './users-roles.repository';
import { UsersRolesService } from './users-roles.service';

@Module({
  imports: [DbModule, AuditModule],
  providers: [UsersRolesRepository, UsersRolesService],
  exports: [UsersRolesService],
})
export class UsersModule {}
