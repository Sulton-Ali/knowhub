import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';

import {
  LEADERBOARD_MATERIALISE_CRON_PATTERN,
  LEADERBOARD_MATERIALISE_JOB_NAME,
  LEADERBOARD_MATERIALISE_QUEUE,
  LEADERBOARD_MATERIALISE_SCHEDULE_JOB_ID,
} from './leaderboard.constants';
import {
  leaderboardMaterialiseJobPayloadSchema,
  type LeaderboardMaterialiseJobPayload,
} from './leaderboard.job';

/**
 * Producer half of `leaderboard.materialise`, registered from `ScoringModule` (imported
 * by `AppModule`) — same `registerQueue`-in-the-feature-module split
 * `ScoringRebuildQueueService` uses, so an ad hoc enqueue is reachable from the API
 * process without depending on the worker module. A debounced on-submit
 * `enqueueMaterialise` call site is a later task (docs/05-API.md § Scoring and
 * gamification); this file only provides the method.
 *
 * Retries: `attempts: 3` with exponential backoff, matching `ScoringRebuildQueueService`
 * — the job is idempotent (a repeated materialise just recomputes the same set-based SQL
 * again), and the hourly scheduler is its own self-healing backstop for a permanently
 * lost job, the same reasoning `scoring.rebuild`'s nightly scheduler documents.
 */
@Injectable()
export class LeaderboardQueueService {
  constructor(
    @InjectQueue(LEADERBOARD_MATERIALISE_QUEUE)
    private readonly materialiseQueue: Queue<LeaderboardMaterialiseJobPayload>,
  ) {}

  /** Enqueues an ad hoc materialise run, outside the hourly schedule. */
  async enqueueMaterialise(): Promise<void> {
    const data = leaderboardMaterialiseJobPayloadSchema.parse({});
    await this.materialiseQueue.add(LEADERBOARD_MATERIALISE_JOB_NAME, data, {
      removeOnComplete: 100,
      removeOnFail: 500,
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
    });
  }

  /** Registers the hourly materialise scheduler (see
   * `LEADERBOARD_MATERIALISE_CRON_PATTERN`'s own doc comment for the timing choice). */
  async ensureScheduledMaterialise(): Promise<void> {
    const data = leaderboardMaterialiseJobPayloadSchema.parse({});
    await this.materialiseQueue.upsertJobScheduler(
      LEADERBOARD_MATERIALISE_SCHEDULE_JOB_ID,
      { pattern: LEADERBOARD_MATERIALISE_CRON_PATTERN, tz: 'UTC' },
      {
        name: LEADERBOARD_MATERIALISE_JOB_NAME,
        data,
        opts: {
          removeOnComplete: 100,
          removeOnFail: 500,
        },
      },
    );
  }
}
