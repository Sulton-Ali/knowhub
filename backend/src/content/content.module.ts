import { forwardRef, Module } from '@nestjs/common';

import { DbModule } from '../db/db.module';
import { MediaModule } from '../media/media.module';
import { ModerationModule } from '../moderation/moderation.module';
import { SearchOutboxModule } from '../search/search-outbox.module';
import { ContentController } from './content.controller';
import { ContentMediaController } from './content-media.controller';
import { ContentMediaRepository } from './content-media.repository';
import { ContentMediaService } from './content-media.service';
import { ContentPublicController } from './content-public.controller';
import { ContentPublicService } from './content-public.service';
import { ContentRepository } from './content.repository';
import { ContentService } from './content.service';
import { TeachersPublicController } from './teachers-public.controller';

@Module({
  // `forwardRef` — `ContentController#publish` calls `ModerationService` directly (owner
  // ruling, 2026-08-29 — see `ModerationModule`'s doc comment for the cycle rationale).
  imports: [DbModule, MediaModule, SearchOutboxModule, forwardRef(() => ModerationModule)],
  controllers: [
    ContentController,
    ContentMediaController,
    ContentPublicController,
    TeachersPublicController,
  ],
  providers: [
    ContentRepository,
    ContentService,
    ContentPublicService,
    ContentMediaRepository,
    ContentMediaService,
  ],
  exports: [ContentService, ContentRepository, ContentPublicService, ContentMediaService],
})
export class ContentModule {}
