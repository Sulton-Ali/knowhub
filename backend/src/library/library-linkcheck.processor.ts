import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

import { LIBRARY_LINKCHECK_QUEUE } from './library-linkcheck.constants';
import {
  libraryLinkcheckJobPayloadSchema,
  type LibraryLinkcheckJobPayload,
} from './library-linkcheck.job';
import { LibraryLinkcheckService } from './library-linkcheck.service';

@Processor(LIBRARY_LINKCHECK_QUEUE)
export class LibraryLinkcheckProcessor extends WorkerHost {
  private readonly logger = new Logger(LibraryLinkcheckProcessor.name);

  constructor(private readonly linkcheckService: LibraryLinkcheckService) {
    super();
  }

  async process(job: Job<LibraryLinkcheckJobPayload>): Promise<void> {
    libraryLinkcheckJobPayloadSchema.parse(job.data);
    const result = await this.linkcheckService.runSweep();
    if (result.checked > 0) {
      this.logger.log(
        `Checked library URLs checked=${result.checked} (jobId=${job.id ?? 'unknown'})`,
      );
    }
  }
}
