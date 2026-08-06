import { Controller, Get, Req } from '@nestjs/common';
import type { Request } from 'express';

import { Public } from '../auth/decorators/public.decorator';
import { tagsResponseSchema } from './taxonomy.dto';
import { TaxonomyPublicService } from './taxonomy-public.service';

@Public()
@Controller('tags')
export class TagsPublicController {
  constructor(private readonly publicTaxonomy: TaxonomyPublicService) {}

  @Get()
  async list(@Req() req: Request) {
    const tags = await this.publicTaxonomy.listTags(req.locale);
    return tagsResponseSchema.parse(tags);
  }
}
