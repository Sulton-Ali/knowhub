import { forwardRef, Module } from '@nestjs/common';

import { AssessmentModule } from '../assessment/assessment.module';
import { ContentModule } from '../content/content.module';
import { DbModule } from '../db/db.module';
import { LibraryModule } from '../library/library.module';
import { NotificationsInboxModule } from '../notifications/notifications-inbox.module';
import { PathsModule } from '../paths/paths.module';
import { ModerationController } from './moderation.controller';
import { ModerationRepository } from './moderation.repository';
import { ModerationService } from './moderation.service';

/**
 * The unified moderation queue and approve/reject decisions (docs/03-ARCHITECTURE.md §
 * 2, docs/05-API.md § Moderation). Imports the three target modules for their exported
 * services/repositories — `ContentService.publish`/`.reject`,
 * `AssessmentService.publishTest`/`.rejectTest`,
 * `LibraryRepository.patchItemWithSearchOutbox`/`.transitionFromInReview` — rather than
 * duplicating their transition logic (task instruction: "REUSE"). `learning_paths`
 * ('path' target type) now has a dedicated module (`PathsModule`, T9), but its
 * approve/reject transition deliberately stayed in `ModerationRepository#transitionPath`
 * rather than moving there — see that method's doc comment for why (no functional
 * change available to make: the search-outbox drain has no consumer for `entity =
 * 'path'` yet).
 *
 * `forwardRef` on all three (owner ruling, 2026-08-29 — "direct publish routes
 * DELEGATE"): `POST /content/{id}/publish`, `POST /tests/{id}/publish` and the library
 * moderator status-PATCH path now call `ModerationService` themselves, so each of those
 * three modules imports this one back — a genuine module-level cycle, resolved the
 * standard NestJS way. No provider-level `forwardRef` is needed alongside it:
 * `ContentController`/`TestsController`/`LibraryService` inject `ModerationService`
 * directly, and `ModerationService` injects `ContentService`/`AssessmentService`/
 * `LibraryRepository` directly — none of those four files imports another file that
 * imports it back, so there is no class-level import cycle, only this module-level one.
 *
 * `PathsModule` (Phase 7 T4c, `GET /moderation/path/{id}`): `ModerationService` now also
 * injects `PathsRepository` to reuse its existing status-agnostic `findPathById`/
 * `listTranslations`/`listItems`/`listContentTitles`/`listTestTitles` reads rather than
 * re-deriving a path detail read from raw schema access the way
 * `ModerationRepository#transitionPath`/`fetchPathCandidates` already do for the
 * write/queue paths. `PathsModule` already `forwardRef`s this module (precautionary, its
 * own doc comment says) for `PathsService#patchPath`'s moderator-approve branch — this
 * import makes that cycle a genuine two-way one, same shape as the other three.
 */
@Module({
  imports: [
    DbModule,
    forwardRef(() => ContentModule),
    forwardRef(() => LibraryModule),
    forwardRef(() => AssessmentModule),
    forwardRef(() => PathsModule),
    NotificationsInboxModule,
  ],
  controllers: [ModerationController],
  providers: [ModerationRepository, ModerationService],
  exports: [ModerationService],
})
export class ModerationModule {}
