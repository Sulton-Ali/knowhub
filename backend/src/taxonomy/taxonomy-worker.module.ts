import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { TAXONOMY_TAG_COUNT_REBUILD_QUEUE } from './taxonomy-tag-count-rebuild.constants';
import { TaxonomyTagCountRebuildProcessor } from './taxonomy-tag-count-rebuild.processor';
import { TaxonomyModule } from './taxonomy.module';

/** BullMQ consumer for `taxonomy.tag-count-rebuild` — import only from the worker entrypoint. */
@Module({
  imports: [
    TaxonomyModule,
    BullModule.registerQueue({
      name: TAXONOMY_TAG_COUNT_REBUILD_QUEUE,
    }),
  ],
  providers: [TaxonomyTagCountRebuildProcessor],
})
export class TaxonomyWorkerModule {}
