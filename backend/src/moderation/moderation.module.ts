import { Module } from '@nestjs/common';

import { AssessmentModule } from '../assessment/assessment.module';
import { ContentModule } from '../content/content.module';
import { DbModule } from '../db/db.module';
import { LibraryModule } from '../library/library.module';
import { NotificationsInboxModule } from '../notifications/notifications-inbox.module';
import { ModerationController } from './moderation.controller';
import { ModerationRepository } from './moderation.repository';
import { ModerationService } from './moderation.service';

/**
 * The unified moderation queue and approve/reject decisions (docs/03-ARCHITECTURE.md §
 * 2, docs/05-API.md § Moderation). Imports the three target modules for their exported
 * services/repositories — `ContentService.publish`/`.reject`,
 * `AssessmentService.publishTest`/`.rejectTest`,
 * `LibraryRepository.patchItemWithSearchOutbox` — rather than duplicating their
 * transition logic (task instruction: "REUSE"). `learning_paths` ('path' target type)
 * has no dedicated module yet (T9), so its transition lives directly in
 * `ModerationRepository`.
 */
@Module({
  imports: [DbModule, ContentModule, LibraryModule, AssessmentModule, NotificationsInboxModule],
  controllers: [ModerationController],
  providers: [ModerationRepository, ModerationService],
})
export class ModerationModule {}
