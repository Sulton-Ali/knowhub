import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { LIBRARY_LINKCHECK_QUEUE } from './library-linkcheck.constants';
import { LibraryLinkcheckModule } from './library-linkcheck.module';
import { LibraryLinkcheckProcessor } from './library-linkcheck.processor';
import { LibraryLinkcheckSchedulerService } from './library-linkcheck-scheduler.service';

/** BullMQ consumer for `library.linkcheck` — import only from the worker entrypoint. */
@Module({
  imports: [
    LibraryLinkcheckModule,
    BullModule.registerQueue({
      name: LIBRARY_LINKCHECK_QUEUE,
    }),
  ],
  providers: [LibraryLinkcheckProcessor, LibraryLinkcheckSchedulerService],
})
export class LibraryWorkerModule {}
