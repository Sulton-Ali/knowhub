import { forwardRef, Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { DbModule } from '../db/db.module';
import { MediaModule } from '../media/media.module';
import { ModerationModule } from '../moderation/moderation.module';
import { PathsController } from './paths.controller';
import { PathsRepository } from './paths.repository';
import { PathsService } from './paths.service';

/**
 * Learning paths — authoring, public reads and progress (`docs/03-ARCHITECTURE.md` §
 * Backend module map's `paths` row; `docs/05-API.md` § Learning paths).
 *
 * `forwardRef` on `ModerationModule` — `PathsService#patchPath` calls `ModerationService`
 * directly for a moderator's `published` status-PATCH. UPDATE (Phase 7 T4c, 2026-08-30):
 * this WAS not a genuine module-level cycle when written — `ModerationModule` resolved the
 * `path` moderation transition through `ModerationRepository#transitionPath` directly, not
 * through `PathsModule`. It is one now: `ModerationService#getPathDetail` (`GET
 * /moderation/path/{id}`) needs `PathsRepository`'s status-agnostic reads
 * (`findPathById`/`listTranslations`/`listItems`/`listContentTitles`/`listTestTitles`), so
 * `ModerationModule` now `forwardRef`s `PathsModule` too — the same genuine two-way cycle
 * `ContentModule`/`LibraryModule`/`AssessmentModule` already have with `ModerationModule`,
 * for the same reason (see `ModerationModule`'s own doc comment). `AuditModule` for that
 * same decision's audit-log row, written explicitly because the PATCH route is shared
 * with ordinary teacher edits and cannot carry a blanket `@Audited()`. No `SearchOutboxModule`
 * import: `path` is a modelled `search_entity`/index (`04-DATA-MODEL.md` § 11,
 * `03-ARCHITECTURE.md` § 4) but the outbox drain's document builder has no case for it
 * yet (`search-drain-document.builder.ts#planForRows` silently skips, then the drain
 * still deletes, any outbox row whose `entity` it does not recognise) — adding a
 * producer now would enqueue rows that are claimed and discarded without ever reaching
 * Meilisearch. Same pre-existing gap as `test` (see `AssessmentModule`/`rejectTest`'s
 * comments); wiring the consumer side is `search` module territory, out of this task's
 * scope. Flagged for the owner in the T9 report.
 */
@Module({
  imports: [DbModule, AuthModule, MediaModule, AuditModule, forwardRef(() => ModerationModule)],
  controllers: [PathsController],
  providers: [PathsRepository, PathsService],
  exports: [PathsService, PathsRepository],
})
export class PathsModule {}
