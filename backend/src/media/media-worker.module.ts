import { Module } from '@nestjs/common';

import { MediaModule } from './media.module';
import { MediaProcessProcessor } from './media-process.processor';
import { MediaProcessService } from './media-process.service';

/** BullMQ consumer for `media.process` — import only from the worker entrypoint. */
@Module({
  imports: [MediaModule],
  providers: [MediaProcessService, MediaProcessProcessor],
})
export class MediaWorkerModule {}
