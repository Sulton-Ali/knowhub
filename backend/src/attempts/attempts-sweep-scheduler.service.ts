import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import { AttemptsSweepQueueService } from './attempts-sweep-queue.service';

/** Worker-only: one-minute `attempts.sweep` sweep (docs/04-DATA-MODEL.md § 7). */
@Injectable()
export class AttemptsSweepSchedulerService implements OnModuleInit {
  private readonly logger = new Logger(AttemptsSweepSchedulerService.name);

  constructor(private readonly queueService: AttemptsSweepQueueService) {}

  async onModuleInit(): Promise<void> {
    await this.queueService.ensureScheduledSweep();
    this.logger.log('attempts_sweep_scheduled');
  }
}
