import { Module } from '@nestjs/common';

import { DbModule } from '../db/db.module';
import { MediaModule } from '../media/media.module';
import { ContentController } from './content.controller';
import { ContentRepository } from './content.repository';
import { ContentService } from './content.service';

@Module({
  imports: [DbModule, MediaModule],
  controllers: [ContentController],
  providers: [ContentRepository, ContentService],
  exports: [ContentService, ContentRepository],
})
export class ContentModule {}
