import { Module } from '@nestjs/common';

import { DbModule } from '../db/db.module';
import { NotificationsInboxModule } from '../notifications/notifications-inbox.module';
import { UsersModule } from '../users/users.module';
import { ModerationApplicationsController } from './moderation-applications.controller';
import { TeacherApplicationController } from './teacher-application.controller';
import { TeacherApplicationsRepository } from './teacher-applications.repository';
import { TeacherApplicationsService } from './teacher-applications.service';

/**
 * The teacher-application flow (docs/04-DATA-MODEL.md § 3): `POST
 * /me/teacher-application`, `GET /moderation/applications`, `POST
 * /moderation/applications/{id}/decide`. Imports `UsersModule` for
 * `UsersRolesService#grantRoleInTransaction` (the same role-grant path `POST
 * /admin/users/{id}/roles` uses) and `NotificationsInboxModule` for `NotificationsProducer`
 * — this module writes no `notifications`/`user_roles` row directly.
 */
@Module({
  imports: [DbModule, UsersModule, NotificationsInboxModule],
  controllers: [TeacherApplicationController, ModerationApplicationsController],
  providers: [TeacherApplicationsRepository, TeacherApplicationsService],
})
export class TeacherApplicationsModule {}
