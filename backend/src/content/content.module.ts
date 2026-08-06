import { Module } from '@nestjs/common';

import { DbModule } from '../db/db.module';
import { MediaModule } from '../media/media.module';
import { SearchOutboxModule } from '../search/search-outbox.module';
import { ContentController } from './content.controller';
import { ContentPublicController } from './content-public.controller';
import { ContentPublicService } from './content-public.service';
import { ContentRepository } from './content.repository';
import { ContentService } from './content.service';
import { TeachersPublicController } from './teachers-public.controller';

@Module({
  imports: [DbModule, MediaModule, SearchOutboxModule],
  controllers: [ContentController, ContentPublicController, TeachersPublicController],
  providers: [ContentRepository, ContentService, ContentPublicService],
  exports: [ContentService, ContentRepository, ContentPublicService],
})
export class ContentModule {}
