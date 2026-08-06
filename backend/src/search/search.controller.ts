import { Controller, Get, Query, Req } from '@nestjs/common';
import type { Request } from 'express';

import { ErrorCode, searchQuerySchema, searchResponseSchema } from '@knowhub/contracts';

import { Public } from '../auth/decorators/public.decorator';
import { ThrottleSearch } from '../rate-limit/rate-limit.decorators';
import { throwSearchDomainError } from './search-domain.error';
import { SearchService } from './search.service';
import { zodErrorToValidationFields } from './search-validation';

@Public()
@Controller('search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Get()
  @ThrottleSearch()
  async search(@Req() req: Request, @Query() queryRaw: Record<string, unknown>) {
    const parsed = searchQuerySchema.safeParse(queryRaw);
    if (!parsed.success) {
      throwSearchDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }

    const page = await this.searchService.search(parsed.data, req.locale, req.knowHubUserId);
    return searchResponseSchema.parse(page);
  }
}
