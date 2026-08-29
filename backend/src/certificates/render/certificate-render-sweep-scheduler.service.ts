import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import { CertificateRenderSweepQueueService } from './certificate-render-sweep-queue.service';

/** Worker-only: the 15-minute `certificate.render-sweep` catch-up backstop (this task's
 * design note; see `CERTIFICATE_RENDER_SWEEP_INTERVAL_MS`'s own doc comment). */
@Injectable()
export class CertificateRenderSweepSchedulerService implements OnModuleInit {
  private readonly logger = new Logger(CertificateRenderSweepSchedulerService.name);

  constructor(private readonly queueService: CertificateRenderSweepQueueService) {}

  async onModuleInit(): Promise<void> {
    await this.queueService.ensureScheduledSweep();
    this.logger.log('certificate_render_sweep_scheduled');
  }
}
