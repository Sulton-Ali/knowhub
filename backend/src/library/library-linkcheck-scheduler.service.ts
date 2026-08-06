import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import { LibraryLinkcheckQueueService } from './library-linkcheck-queue.service';

/** Worker-only: weekly `library.linkcheck` sweep (docs/04-DATA-MODEL.md § 5). */
@Injectable()
export class LibraryLinkcheckSchedulerService implements OnModuleInit {
  private readonly logger = new Logger(LibraryLinkcheckSchedulerService.name);

  constructor(private readonly queueService: LibraryLinkcheckQueueService) {}

  async onModuleInit(): Promise<void> {
    await this.queueService.ensureScheduledSweep();
    this.logger.log('library_linkcheck_sweep_scheduled');
  }
}
