import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { DbModule } from '../db/db.module';
import { LIBRARY_LINKCHECK_QUEUE } from './library-linkcheck.constants';
import { LibraryLinkcheckQueueService } from './library-linkcheck-queue.service';
import {
  LibraryLinkcheckDefaultProbe,
  LibraryLinkcheckService,
} from './library-linkcheck.service';
import { LIBRARY_LINK_PROBE } from './library-linkcheck.port';
import { LibraryModule } from './library.module';

@Module({
  imports: [
    DbModule,
    LibraryModule,
    BullModule.registerQueue({
      name: LIBRARY_LINKCHECK_QUEUE,
    }),
  ],
  providers: [
    LibraryLinkcheckService,
    LibraryLinkcheckQueueService,
    LibraryLinkcheckDefaultProbe,
    {
      provide: LIBRARY_LINK_PROBE,
      useExisting: LibraryLinkcheckDefaultProbe,
    },
  ],
  exports: [LibraryLinkcheckService, LibraryLinkcheckQueueService],
})
export class LibraryLinkcheckModule {}
