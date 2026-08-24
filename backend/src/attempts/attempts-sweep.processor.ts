import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

import { ATTEMPTS_SWEEP_QUEUE } from './attempts-sweep.constants';
import { attemptsSweepJobPayloadSchema, type AttemptsSweepJobPayload } from './attempts-sweep.job';
import { AttemptsSweepService } from './attempts-sweep.service';

@Processor(ATTEMPTS_SWEEP_QUEUE)
export class AttemptsSweepProcessor extends WorkerHost {
  private readonly logger = new Logger(AttemptsSweepProcessor.name);

  constructor(private readonly sweepService: AttemptsSweepService) {
    super();
  }

  async process(job: Job<AttemptsSweepJobPayload>): Promise<void> {
    attemptsSweepJobPayloadSchema.parse(job.data);
    const result = await this.sweepService.sweepOnce();

    if (result.due > 0) {
      this.logger.log(
        `Swept attempts due=${result.due} expired=${result.expired} alreadyFinalised=${result.alreadyFinalised} abandoned=${result.abandoned} failed=${result.failed} (jobId=${job.id ?? 'unknown'})`,
      );
    }

    // `failed` means an attempt could be neither graded nor abandoned and stays
    // `in_progress` — that student stays locked out of the test, and
    // `findDueAttemptIds` orders oldest-`deadline_at`-first so this same attempt sits at
    // the front of every later batch. A run that reports `failed > 0` is not a clean
    // run even though `sweepOnce` itself resolved: surface it at error level so it is
    // distinguishable from an idle or fully-successful tick.
    if (result.failed > 0) {
      this.logger.error(
        `attempts.sweep left attempts ungraded and unabandoned failed=${result.failed} (jobId=${job.id ?? 'unknown'})`,
      );
    }
  }
}
