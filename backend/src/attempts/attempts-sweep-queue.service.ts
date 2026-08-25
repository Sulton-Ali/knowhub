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
          // Weighed against THIS job's cadence (1440 ticks/day), not inherited from
          // `library.linkcheck`'s weekly one, and deliberately kept. A completed sweep
          // carries no information — the payload is `{}` and `process` returns void — so
          // a retained job says only "a tick happened at T"; 100 of them (~100 minutes
          // here) answer the only question that set can answer, "is the scheduler still
          // ticking?". The audit trail is the processor's `logger.log`/`logger.error`
          // lines, which carry the due/expired/abandoned/failed counts and outlive Redis.
          // `removeOnFail` counts failures, not minutes: sporadic ones are retained for a
          // long time, and only a sustained outage fills the window in ~8 hours, where
          // the newest 500 identical errors are worth as much as the oldest and the onset
          // is in the logs anyway. Bounded counts keep Redis flat on the 8 GB VPS, and
          // `search.drain`'s scheduler already runs the same 100/500 at a 2s tick.
          removeOnComplete: 100,
          removeOnFail: 500,
        },
      },
    );
  }
}
