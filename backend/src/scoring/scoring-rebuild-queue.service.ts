import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';

import { SCORING_REBUILD_JOB_NAME, SCORING_REBUILD_QUEUE } from './scoring-rebuild.constants';
import {
  scoringRebuildJobPayloadSchema,
  type ScoringRebuildJobPayload,
} from './scoring-rebuild.job';

/**
 * Producer half of `scoring.rebuild`, registered from `ScoringModule` (imported by
 * `AppModule`) so it is reachable from the API process — the same `registerQueue`-in-the-
 * feature-module, `registerQueue`-again-in-the-worker-module split `MediaModule` /
 * `MediaWorkerModule` use for `media.process`, not the worker-only pattern
 * `AttemptsSweepQueueService` uses for its OWN self-ticking scheduler. Grading (this
 * module never touches it) is the eventual caller of `enqueueUserRebuild` — see this
 * file's own module header for why that call site is a later task, not this one.
 */
@Injectable()
export class ScoringRebuildQueueService {
  constructor(
    @InjectQueue(SCORING_REBUILD_QUEUE)
    private readonly rebuildQueue: Queue<ScoringRebuildJobPayload>,
  ) {}

  /** Enqueues a full rebuild — every user with ledger/attempt/certificate activity. */
  async enqueueFullRebuild(): Promise<void> {
    const data = scoringRebuildJobPayloadSchema.parse({});
    await this.rebuildQueue.add(SCORING_REBUILD_JOB_NAME, data, {
      removeOnComplete: 100,
      removeOnFail: 500,
    });
  }

  /** Enqueues a rebuild for exactly one user (`{ userId }` payload). */
  async enqueueUserRebuild(userId: string): Promise<void> {
    const data = scoringRebuildJobPayloadSchema.parse({ userId });
    await this.rebuildQueue.add(SCORING_REBUILD_JOB_NAME, data, {
      removeOnComplete: 100,
      removeOnFail: 500,
    });
  }
}
