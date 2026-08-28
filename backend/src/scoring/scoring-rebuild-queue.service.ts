import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';

import {
  SCORING_REBUILD_CRON_PATTERN,
  SCORING_REBUILD_JOB_NAME,
  SCORING_REBUILD_QUEUE,
  SCORING_REBUILD_SCHEDULE_JOB_ID,
} from './scoring-rebuild.constants';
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
 *
 * Retries: both `enqueue*` methods below add `attempts: 3` with exponential backoff,
 * matching `SearchDrainQueueService`'s shape rather than `media.process`'s/email's
 * `attempts: 5`. The job is idempotent (a repeated `rebuildAll`/`rebuildForUser` just
 * recomputes the same set-based SQL again), so retrying is unconditionally safe — the
 * question is only how many attempts before giving up, not whether to give up. Like
 * `search.drain`, `scoring.rebuild` now has a scheduled backstop (`ensureScheduledFullRebuild`
 * below), so a permanently-lost job still self-heals at the next nightly run; `media.process`
 * and email have no such backstop and would genuinely lose a one-off user-facing action (an
 * uploaded image never gets its derivatives, an email never gets resent), which is why they
 * spend 2 extra attempts. `scoring.rebuild` does not need to.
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
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
    });
  }

  /** Enqueues a rebuild for exactly one user (`{ userId }` payload). */
  async enqueueUserRebuild(userId: string): Promise<void> {
    const data = scoringRebuildJobPayloadSchema.parse({ userId });
    await this.rebuildQueue.add(SCORING_REBUILD_JOB_NAME, data, {
      removeOnComplete: 100,
      removeOnFail: 500,
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
    });
  }

  /** Registers the nightly full-rebuild scheduler (see `SCORING_REBUILD_CRON_PATTERN`'s own
   * doc comment for the timing choice) — the self-healing backstop the retry comment above
   * relies on. */
  async ensureScheduledFullRebuild(): Promise<void> {
    const data = scoringRebuildJobPayloadSchema.parse({});
    await this.rebuildQueue.upsertJobScheduler(
      SCORING_REBUILD_SCHEDULE_JOB_ID,
      { pattern: SCORING_REBUILD_CRON_PATTERN, tz: 'UTC' },
      {
        name: SCORING_REBUILD_JOB_NAME,
        data,
        opts: {
          removeOnComplete: 100,
          removeOnFail: 500,
        },
      },
    );
  }
}
