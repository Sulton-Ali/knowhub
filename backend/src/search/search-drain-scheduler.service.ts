import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import { SearchDrainQueueService } from './search-drain-queue.service';

/** Worker-only: periodic `search.drain` sweep (ADR-002). */
@Injectable()
export class SearchDrainSchedulerService implements OnModuleInit {
  private readonly logger = new Logger(SearchDrainSchedulerService.name);

  constructor(private readonly queueService: SearchDrainQueueService) {}

  async onModuleInit(): Promise<void> {
    await this.queueService.ensureScheduledSweep();
    this.logger.log('search_drain_sweep_scheduled');
  }
}
