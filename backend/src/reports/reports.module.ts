import { Module } from '@nestjs/common';

import { DbModule } from '../db/db.module';
import { ModerationReportsController } from './moderation-reports.controller';
import { ReportsController } from './reports.controller';
import { ReportsRepository } from './reports.repository';
import { ReportsService } from './reports.service';

/**
 * The `reports` sub-domain (docs/04-DATA-MODEL.md § 9 — `reports`): `POST /reports`
 * (file, any authenticated user), `GET /moderation/reports` and
 * `POST /moderation/reports/{id}/resolve` (both moderator-only). No notifications:
 * `notificationTypeSchema` has no `report.*` member this phase — reporters are not
 * notified when their report is resolved (owner scope, `packages/contracts/src/
 * notifications.ts`), so this module does not depend on `NotificationsInboxModule`.
 */
@Module({
  imports: [DbModule],
  controllers: [ReportsController, ModerationReportsController],
  providers: [ReportsRepository, ReportsService],
})
export class ReportsModule {}
