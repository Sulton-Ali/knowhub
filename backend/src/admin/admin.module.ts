import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { DbModule } from '../db/db.module';
import { UsersModule } from '../users/users.module';
import { AdminAuditLogController } from './admin-audit-log.controller';
import { AdminAuditLogService } from './admin-audit-log.service';
import { AdminStatsController } from './admin-stats.controller';
import { AdminStatsRepository } from './admin-stats.repository';
import { AdminStatsService } from './admin-stats.service';
import { AdminUsersController } from './admin-users.controller';
import { AdminUsersRepository } from './admin-users.repository';
import { AdminUsersService } from './admin-users.service';

/**
 * Role management, audit-log reading and the platform stats dashboard
 * (docs/05-API.md § Moderation (admin panel) — `/admin/users`, `/admin/audit-log`,
 * `/admin/stats`). `UsersModule` supplies `UsersRolesService`, the single transactional,
 * audited path for `user_roles` writes that `UsersSignupProvisioningService` also uses —
 * see `admin-users.service.ts`'s header comment for why this module does not duplicate
 * it. `AuditModule` supplies `AuditRepository` (read) for `/admin/audit-log`.
 */
@Module({
  imports: [DbModule, AuditModule, UsersModule],
  controllers: [AdminUsersController, AdminAuditLogController, AdminStatsController],
  providers: [
    AdminUsersRepository,
    AdminUsersService,
    AdminAuditLogService,
    AdminStatsRepository,
    AdminStatsService,
  ],
})
export class AdminModule {}
