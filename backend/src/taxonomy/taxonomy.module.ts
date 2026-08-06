import { Module } from '@nestjs/common';

import { DbModule } from '../db/db.module';
import { CategoriesAdminController } from './categories-admin.controller';
import { CategoriesPublicController } from './categories-public.controller';
import { TaxonomyPublicService } from './taxonomy-public.service';
import { TaxonomyRepository } from './taxonomy.repository';
import { TaxonomyService } from './taxonomy.service';

@Module({
  imports: [DbModule],
  controllers: [CategoriesPublicController, CategoriesAdminController],
  providers: [TaxonomyRepository, TaxonomyService, TaxonomyPublicService],
  exports: [TaxonomyService, TaxonomyRepository, TaxonomyPublicService],
})
export class TaxonomyModule {}
