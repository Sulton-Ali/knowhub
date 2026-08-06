import { Controller, Get, Req } from '@nestjs/common';
import type { Request } from 'express';

import { Public } from '../auth/decorators/public.decorator';
import { categoriesResponseSchema } from './taxonomy.dto';
import { TaxonomyPublicService } from './taxonomy-public.service';

@Public()
@Controller('categories')
export class CategoriesPublicController {
  constructor(private readonly publicTaxonomy: TaxonomyPublicService) {}

  @Get()
  async list(@Req() req: Request) {
    const tree = await this.publicTaxonomy.listCategoryTree(req.locale);
    return categoriesResponseSchema.parse(tree);
  }
}
