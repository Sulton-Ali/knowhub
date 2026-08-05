import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { AppConfigModule } from '../config/app-config.module';
import { DbModule } from '../db/db.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { MinioStorageAdapter } from './minio-storage.adapter';
import { MEDIA_PROCESS_QUEUE } from './media-process.constants';
import { MediaController } from './media.controller';
import { MediaIdempotencyService } from './media-idempotency.service';
import { MediaQueueService } from './media-queue.service';
import { MediaRepository } from './media.repository';
import { MediaService } from './media.service';
import { STORAGE_PORT } from './media.constants';

@Module({
  imports: [
    AppConfigModule,
    DbModule,
    NotificationsModule,
    BullModule.registerQueue({
      name: MEDIA_PROCESS_QUEUE,
    }),
  ],
  controllers: [MediaController],
  providers: [
    MediaRepository,
    MediaIdempotencyService,
    MediaQueueService,
    MediaService,
    MinioStorageAdapter,
    {
      provide: STORAGE_PORT,
      useExisting: MinioStorageAdapter,
    },
  ],
  exports: [
    MediaService,
    MediaRepository,
    MinioStorageAdapter,
    {
      provide: STORAGE_PORT,
      useExisting: MinioStorageAdapter,
    },
  ],
})
export class MediaModule {}
