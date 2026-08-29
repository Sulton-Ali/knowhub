import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

import { CertificateRenderService } from './certificate-render.service';
import { CERTIFICATE_RENDER_QUEUE } from './certificate-render.constants';
import { CertificateRenderRepository } from './certificate-render.repository';
import {
  certificateRenderJobPayloadSchema,
  type CertificateRenderJobPayload,
} from './certificate-render.job';

@Processor(CERTIFICATE_RENDER_QUEUE)
export class CertificateRenderProcessor extends WorkerHost {
  private readonly logger = new Logger(CertificateRenderProcessor.name);

  constructor(
    private readonly renderService: CertificateRenderService,
    private readonly repository: CertificateRenderRepository,
  ) {
    super();
  }

  async process(job: Job<CertificateRenderJobPayload>): Promise<void> {
    const payload = certificateRenderJobPayloadSchema.parse(job.data);
    await this.renderService.render(payload.certificateId);
    this.logger.log(
      `Rendered certificateId=${payload.certificateId} (jobId=${job.id ?? 'unknown'})`,
    );
  }

  /**
   * `'failed'` fires on EVERY failed attempt, not only the last one — BullMQ's own
   * `Worker.handleFailed` emits it right after `job.moveToFailed`, whether or not the job
   * will be retried (verified against the installed `bullmq@6.0.6` source, not assumed).
   * `moveToFailed` always increments `job.attemptsMade` by 1 before returning, and only
   * schedules a retry when the INCREMENTED value is still below `job.opts.attempts` — so
   * `job.attemptsMade >= job.opts.attempts` here means this WAS the final attempt; nothing
   * will retry it (T8 fix-pass MAJOR 2: "count job-level final failures, not per-attempt").
   * A mid-retry failure (attempts remain) is intentionally NOT recorded — BullMQ's own
   * backoff already handles a transient failure without this counter moving at all.
   */
  @OnWorkerEvent('failed')
  async onFailed(job: Job<CertificateRenderJobPayload> | undefined, error: Error): Promise<void> {
    if (job === undefined) {
      return;
    }
    const attemptsAllowed = job.opts.attempts ?? 1;
    if (job.attemptsMade < attemptsAllowed) {
      return;
    }

    const payload = certificateRenderJobPayloadSchema.safeParse(job.data);
    if (!payload.success) {
      this.logger.error(
        `certificate_render_job_exhausted_bad_payload jobId=${job.id ?? 'unknown'} error=${error.message}`,
      );
      return;
    }

    await this.repository.recordRenderFailure(payload.data.certificateId, error.message);
    this.logger.error(
      `certificate_render_job_exhausted certificateId=${payload.data.certificateId} attemptsMade=${job.attemptsMade} error=${error.message}`,
    );
  }
}
