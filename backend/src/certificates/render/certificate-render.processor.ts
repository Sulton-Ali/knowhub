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
   * `job.finishedOn` — not `job.attemptsMade >= job.opts.attempts` — is the signal this WAS
   * the final attempt and nothing will retry it (T8 third fix-pass MINOR C): inside
   * `moveToFailed`, `Job#shouldRetryJob` decides whether to retry, and `finishedOn` is set
   * ONLY on the non-retry branch — the SAME branch BullMQ itself uses to decide "give up",
   * which also covers a thrown `UnrecoverableError` and a `backoffStrategy` returning `-1`
   * (an attempts-count comparison alone misses both of those; `finishedOn` does not, since
   * it is error-type-independent). A mid-retry failure (`finishedOn` still unset) is
   * intentionally NOT recorded here — BullMQ's own backoff already handles a transient
   * failure without this counter moving at all.
   */
  @OnWorkerEvent('failed')
  async onFailed(job: Job<CertificateRenderJobPayload> | undefined, error: Error): Promise<void> {
    if (job === undefined) {
      return;
    }
    if (!job.finishedOn) {
      return;
    }

    const payload = certificateRenderJobPayloadSchema.safeParse(job.data);
    if (!payload.success) {
      this.logger.error(
        `certificate_render_job_exhausted_bad_payload jobId=${job.id ?? 'unknown'} error=${error.message}`,
      );
      return;
    }

    // Guarded like the sweep's own `recordRenderFailure` call
    // (`certificate-render-sweep.service.ts`'s `certificate_render_sweep_failure_record_failed`)
    // — `@OnWorkerEvent('failed')` is registered by `@nestjs/bullmq` as a bare
    // `EventEmitter` listener, so an unguarded rejection here becomes an
    // `unhandledRejection` and Node 24 exits the whole worker process (email, sweep,
    // everything) rather than just this one job.
    try {
      await this.repository.recordRenderFailure(payload.data.certificateId, error.message);
    } catch (recordError) {
      this.logger.error(
        `certificate_render_job_failure_record_failed certificateId=${payload.data.certificateId} error=${
          recordError instanceof Error ? recordError.message : String(recordError)
        }`,
      );
    }
    this.logger.error(
      `certificate_render_job_exhausted certificateId=${payload.data.certificateId} attemptsMade=${job.attemptsMade} error=${error.message}`,
    );
  }
}
