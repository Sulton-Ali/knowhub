import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

import { CertificateRenderService } from './certificate-render.service';
import { CERTIFICATE_RENDER_QUEUE } from './certificate-render.constants';
import {
  certificateRenderJobPayloadSchema,
  type CertificateRenderJobPayload,
} from './certificate-render.job';

@Processor(CERTIFICATE_RENDER_QUEUE)
export class CertificateRenderProcessor extends WorkerHost {
  private readonly logger = new Logger(CertificateRenderProcessor.name);

  constructor(private readonly renderService: CertificateRenderService) {
    super();
  }

  async process(job: Job<CertificateRenderJobPayload>): Promise<void> {
    const payload = certificateRenderJobPayloadSchema.parse(job.data);
    await this.renderService.render(payload.certificateId);
    this.logger.log(
      `Rendered certificateId=${payload.certificateId} (jobId=${job.id ?? 'unknown'})`,
    );
  }
}
