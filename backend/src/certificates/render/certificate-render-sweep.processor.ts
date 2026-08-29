import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

import { CertificateRenderSweepService } from './certificate-render-sweep.service';
import { CERTIFICATE_RENDER_SWEEP_QUEUE } from './certificate-render.constants';
import {
  certificateRenderSweepJobPayloadSchema,
  type CertificateRenderSweepJobPayload,
} from './certificate-render.job';

@Processor(CERTIFICATE_RENDER_SWEEP_QUEUE)
export class CertificateRenderSweepProcessor extends WorkerHost {
  private readonly logger = new Logger(CertificateRenderSweepProcessor.name);

  constructor(private readonly sweepService: CertificateRenderSweepService) {
    super();
  }

  async process(job: Job<CertificateRenderSweepJobPayload>): Promise<void> {
    certificateRenderSweepJobPayloadSchema.parse(job.data);
    const result = await this.sweepService.sweepOnce();
    this.logger.log(
      `certificate_render_sweep_tick found=${result.found} succeeded=${result.succeeded} failed=${result.failed} ` +
        `reconciledFound=${result.reconciledFound} reconciledIssued=${result.reconciledIssued} reconciledFailed=${result.reconciledFailed}`,
    );
  }
}
