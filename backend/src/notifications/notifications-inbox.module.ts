import { Module } from '@nestjs/common';

import { DbModule } from '../db/db.module';
import { MeNotificationsController } from './notifications-inbox.controller';
import { NotificationsInboxRepository } from './notifications-inbox.repository';
import { NotificationsInboxService } from './notifications-inbox.service';
import { NotificationsProducer } from './notifications-producer.service';

/**
 * The in-app notifications sub-domain (docs/04-DATA-MODEL.md § 9 — `notifications`):
 * `GET /me/notifications`, `POST /me/notifications/{id}/read`, and `NotificationsProducer`
 * — the writer Phase 7 moderation/application-review tasks inject to notify an author or
 * applicant. Named `*Inbox*` to stay distinct from `./notifications.module.ts`
 * (`NotificationsModule`), the pre-existing email-send queue/worker module in this same
 * directory — in-app only this phase, no email wiring here (owner ruling 2026-08-29).
 * `NotificationsProducer` and `NotificationsInboxRepository` are exported for exactly
 * that consumer, matching this repo's `BadgesModule`/`LibraryModule` precedent of
 * exporting the repository alongside the service that owns it.
 */
@Module({
  imports: [DbModule],
  controllers: [MeNotificationsController],
  providers: [NotificationsInboxRepository, NotificationsInboxService, NotificationsProducer],
  exports: [NotificationsInboxRepository, NotificationsProducer],
})
export class NotificationsInboxModule {}
