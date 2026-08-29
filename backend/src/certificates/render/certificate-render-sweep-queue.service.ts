import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';

import {
  CERTIFICATE_RENDER_SWEEP_INTERVAL_MS,
  CERTIFICATE_RENDER_SWEEP_JOB_NAME,
  CERTIFICATE_RENDER_SWEEP_QUEUE,
  CERTIFICATE_RENDER_SWEEP_SCHEDULER_JOB_ID,
} from './certificate-render.constants';
import {
  certificateRenderSweepJobPayloadSchema,
  type CertificateRenderSweepJobPayload,
} from './certificate-render.job';

/** Registers the repeatable catch-up sweep — the same `upsertJobScheduler` shape
 * `AttemptsSweepQueueService.ensureScheduledSweep` / `ScoringRebuildQueueService
 * .ensureScheduledFullRebuild` use. Worker-only: called from
 * `CertificateRenderSweepSchedulerService.onModuleInit`, never from the API process. */
@Injectable()
export class CertificateRenderSweepQueueService {
  constructor(
    @InjectQueue(CERTIFICATE_RENDER_SWEEP_QUEUE)
    private readonly sweepQueue: Queue<CertificateRenderSweepJobPayload>,
  ) {}

  async ensureScheduledSweep(): Promise<void> {
    const data = certificateRenderSweepJobPayloadSchema.parse({});
    await this.sweepQueue.upsertJobScheduler(
      CERTIFICATE_RENDER_SWEEP_SCHEDULER_JOB_ID,
      { every: CERTIFICATE_RENDER_SWEEP_INTERVAL_MS },
      {
        name: CERTIFICATE_RENDER_SWEEP_JOB_NAME,
        data,
        opts: {
          removeOnComplete: 100,
          removeOnFail: 500,
        },
      },
    );
  }
}
