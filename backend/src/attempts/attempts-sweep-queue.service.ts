import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';

import {
  ATTEMPTS_SWEEP_INTERVAL_MS,
  ATTEMPTS_SWEEP_JOB_NAME,
  ATTEMPTS_SWEEP_QUEUE,
  ATTEMPTS_SWEEP_SCHEDULER_JOB_ID,
} from './attempts-sweep.constants';
import { attemptsSweepJobPayloadSchema, type AttemptsSweepJobPayload } from './attempts-sweep.job';

@Injectable()
export class AttemptsSweepQueueService {
  constructor(
    @InjectQueue(ATTEMPTS_SWEEP_QUEUE)
    private readonly sweepQueue: Queue<AttemptsSweepJobPayload>,
  ) {}

  async ensureScheduledSweep(): Promise<void> {
    const data = attemptsSweepJobPayloadSchema.parse({});
    await this.sweepQueue.upsertJobScheduler(
      ATTEMPTS_SWEEP_SCHEDULER_JOB_ID,
      { every: ATTEMPTS_SWEEP_INTERVAL_MS },
      {
        name: ATTEMPTS_SWEEP_JOB_NAME,
        data,
        opts: {
          removeOnComplete: 100,
          removeOnFail: 500,
        },
      },
    );
  }
}
