import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';

import type { Env } from '../config/env.schema';
import {
  SEARCH_DRAIN_JOB_NAME,
  SEARCH_DRAIN_QUEUE,
  SEARCH_DRAIN_SWEEP_JOB_ID,
} from './search-drain.constants';
import { searchDrainJobPayloadSchema, type SearchDrainJobPayload } from './search-drain.job';

@Injectable()
export class SearchDrainQueueService {
  private readonly logger = new Logger(SearchDrainQueueService.name);

  constructor(
    @InjectQueue(SEARCH_DRAIN_QUEUE)
    private readonly searchDrainQueue: Queue<SearchDrainJobPayload>,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Best-effort prompt drain — lost enqueue is harmless (scheduled sweep covers it). */
  async enqueueDrainBestEffort(): Promise<void> {
    const data = searchDrainJobPayloadSchema.parse({});
    try {
      await this.searchDrainQueue.add(SEARCH_DRAIN_JOB_NAME, data, {
        removeOnComplete: 1000,
        removeOnFail: 5000,
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
      });
    } catch (err) {
      this.logger.debug(`search_drain_enqueue_skipped reason=${errorMessage(err)}`);
    }
  }

  /** Registers the periodic sweep required for correctness when enqueue is lost. */
  async ensureScheduledSweep(): Promise<void> {
    const every = this.config.get('SEARCH_DRAIN_INTERVAL_MS', { infer: true });
    const data = searchDrainJobPayloadSchema.parse({});
    await this.searchDrainQueue.upsertJobScheduler(
      SEARCH_DRAIN_SWEEP_JOB_ID,
      { every },
      {
        name: SEARCH_DRAIN_JOB_NAME,
        data,
        opts: {
          removeOnComplete: 100,
          removeOnFail: 500,
        },
      },
    );
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}
