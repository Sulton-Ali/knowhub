import { forwardRef, Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { DbModule } from '../db/db.module';
import { ModerationModule } from '../moderation/moderation.module';
import { SearchOutboxModule } from '../search/search-outbox.module';
import { LibraryController } from './library.controller';
import { LibraryRepository } from './library.repository';
import { LibraryService } from './library.service';

@Module({
  // `forwardRef` on `ModerationModule` — `LibraryService#patchItem` calls
  // `ModerationService` directly for a moderator's `published`/`rejected` status-PATCH
  // (owner ruling, 2026-08-29 — see `ModerationModule`'s doc comment for the cycle
  // rationale). `AuditModule` for the same decision's audit-log row — that PATCH route
  // is shared with ordinary teacher edits, so it cannot carry a blanket `@Audited()`
  // the way the dedicated moderation/content/test routes do; the audit write happens
  // only on the moderation-decision branch, called explicitly.
  imports: [
    DbModule,
    AuthModule,
    SearchOutboxModule,
    AuditModule,
    forwardRef(() => ModerationModule),
  ],
  controllers: [LibraryController],
  providers: [LibraryRepository, LibraryService],
  exports: [LibraryService, LibraryRepository],
})
export class LibraryModule {}
