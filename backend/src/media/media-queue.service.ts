import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';

import { MEDIA_PROCESS_JOB_NAME, MEDIA_PROCESS_QUEUE } from './media-process.constants';
import { mediaProcessJobPayloadSchema, type MediaProcessJobPayload } from './media-process.job';

@Injectable()
export class MediaQueueService {
  constructor(
    @InjectQueue(MEDIA_PROCESS_QUEUE)
    private readonly mediaProcessQueue: Queue<MediaProcessJobPayload>,
  ) {}

  async enqueueProcess(mediaId: string): Promise<void> {
    const existing = await this.mediaProcessQueue.getJob(mediaId);
    if (existing !== undefined) {
      return;
    }

    const data = mediaProcessJobPayloadSchema.parse({ mediaId });
    await this.mediaProcessQueue.add(MEDIA_PROCESS_JOB_NAME, data, {
      jobId: mediaId,
      removeOnComplete: 1000,
      removeOnFail: 5000,
      attempts: 5,
      backoff: { type: 'exponential', delay: 2000 },
    });
  }
}
