import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

import { MEDIA_PROCESS_QUEUE } from './media-process.constants';
import { mediaProcessJobPayloadSchema, type MediaProcessJobPayload } from './media-process.job';
import { MediaProcessService } from './media-process.service';

@Processor(MEDIA_PROCESS_QUEUE)
export class MediaProcessProcessor extends WorkerHost {
  private readonly logger = new Logger(MediaProcessProcessor.name);

  constructor(private readonly mediaProcessService: MediaProcessService) {
    super();
  }

  async process(job: Job<MediaProcessJobPayload>): Promise<void> {
    const payload = mediaProcessJobPayloadSchema.parse(job.data);
    await this.mediaProcessService.process(payload.mediaId);
    this.logger.log(`Processed mediaId=${payload.mediaId} (jobId=${job.id ?? 'unknown'})`);
  }
}
