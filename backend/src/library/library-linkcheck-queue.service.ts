import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';

import {
  LIBRARY_LINKCHECK_INTERVAL_MS,
  LIBRARY_LINKCHECK_JOB_NAME,
  LIBRARY_LINKCHECK_QUEUE,
  LIBRARY_LINKCHECK_SWEEP_JOB_ID,
} from './library-linkcheck.constants';
import {
  libraryLinkcheckJobPayloadSchema,
  type LibraryLinkcheckJobPayload,
} from './library-linkcheck.job';

@Injectable()
export class LibraryLinkcheckQueueService {
  constructor(
    @InjectQueue(LIBRARY_LINKCHECK_QUEUE)
    private readonly linkcheckQueue: Queue<LibraryLinkcheckJobPayload>,
  ) {}

  async ensureScheduledSweep(): Promise<void> {
    const data = libraryLinkcheckJobPayloadSchema.parse({});
    await this.linkcheckQueue.upsertJobScheduler(
      LIBRARY_LINKCHECK_SWEEP_JOB_ID,
      { every: LIBRARY_LINKCHECK_INTERVAL_MS },
      {
        name: LIBRARY_LINKCHECK_JOB_NAME,
        data,
        opts: {
          removeOnComplete: 100,
          removeOnFail: 500,
        },
      },
    );
  }
}
