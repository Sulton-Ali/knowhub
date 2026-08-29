import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';

import {
  CERTIFICATE_RENDER_JOB_ATTEMPTS,
  CERTIFICATE_RENDER_JOB_BACKOFF_DELAY_MS,
  CERTIFICATE_RENDER_JOB_NAME,
  CERTIFICATE_RENDER_QUEUE,
} from './certificate-render.constants';
import {
  certificateRenderJobPayloadSchema,
  type CertificateRenderJobPayload,
} from './certificate-render.job';

/** Same duplicate-jobId detection `media-queue.service.ts` uses — different BullMQ/Redis
 * client error message shapes across versions all mention "job" and "exist". */
function isDuplicateJobIdError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    return false;
  }
  const message = err.message.toLowerCase();
  return message.includes('job') && message.includes('exist');
}

/**
 * Producer for `certificate.render`, registered from `CertificatesModule` (imported by
 * `AppModule`) so it is reachable from the API process — the `media.process` /
 * `MediaQueueService` split (producer in the feature module, processor in the worker
 * module), per this task's own instructions.
 */
@Injectable()
export class CertificateRenderQueueService {
  constructor(
    @InjectQueue(CERTIFICATE_RENDER_QUEUE)
    private readonly renderQueue: Queue<CertificateRenderJobPayload>,
  ) {}

  /** `jobId = certificateId` — the same "duplicate enqueue is a no-op" idempotency shape
   * `MediaQueueService.enqueueProcess` uses, so a retried grading job or a repeated
   * manual-issue idempotency replay never queues two render jobs for the same PDF. */
  async enqueueRender(certificateId: string): Promise<void> {
    const existing = await this.renderQueue.getJob(certificateId);
    if (existing !== undefined) {
      return;
    }

    const data = certificateRenderJobPayloadSchema.parse({ certificateId });
    try {
      await this.renderQueue.add(CERTIFICATE_RENDER_JOB_NAME, data, {
        jobId: certificateId,
        removeOnComplete: 1000,
        removeOnFail: 5000,
        attempts: CERTIFICATE_RENDER_JOB_ATTEMPTS,
        backoff: { type: 'exponential', delay: CERTIFICATE_RENDER_JOB_BACKOFF_DELAY_MS },
      });
    } catch (err) {
      if (isDuplicateJobIdError(err)) {
        return;
      }
      const raced = await this.renderQueue.getJob(certificateId);
      if (raced !== undefined) {
        return;
      }
      throw err;
    }
  }
}
