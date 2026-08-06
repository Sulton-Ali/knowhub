import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { DbModule } from '../db/db.module';
import { CategoriesAdminController } from './categories-admin.controller';
import { CategoriesPublicController } from './categories-public.controller';
import { TagsAdminController } from './tags-admin.controller';
import { TagsPublicController } from './tags-public.controller';
import { TAXONOMY_TAG_COUNT_REBUILD_QUEUE } from './taxonomy-tag-count-rebuild.constants';
import { TaxonomyTagCountRebuildService } from './taxonomy-tag-count-rebuild.service';
import { TaxonomyPublicService } from './taxonomy-public.service';
import { TaxonomyRepository } from './taxonomy.repository';
import { TaxonomyService } from './taxonomy.service';

@Module({
  imports: [
    DbModule,
    BullModule.registerQueue({
      name: TAXONOMY_TAG_COUNT_REBUILD_QUEUE,
    }),
  ],
  controllers: [
    CategoriesPublicController,
    CategoriesAdminController,
    TagsPublicController,
    TagsAdminController,
  ],
  providers: [
    TaxonomyRepository,
    TaxonomyService,
    TaxonomyPublicService,
    TaxonomyTagCountRebuildService,
  ],
  exports: [
    TaxonomyService,
    TaxonomyRepository,
    TaxonomyPublicService,
    TaxonomyTagCountRebuildService,
  ],
})
export class TaxonomyModule {}
