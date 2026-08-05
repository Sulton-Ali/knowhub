import { Controller, Get, Param, ParseUUIDPipe, Query, Req } from '@nestjs/common';
import type { Request } from 'express';

import { ErrorCode, type LocaleCode } from '@knowhub/contracts';

import { Public } from '../auth/decorators/public.decorator';
import { throwContentDomainError } from './content-domain.error';
import { zodErrorToValidationFields } from './content-validation';
import {
  contentDetailResponseSchema,
  contentListQuerySchema,
  contentListResponseSchema,
  contentPublicListQuerySchema,
} from './content.dto';
import { ContentPublicService } from './content-public.service';

const RESERVED_SLUGS = new Set(['mine']);

@Public()
@Controller('content')
export class ContentPublicController {
  constructor(private readonly publicContent: ContentPublicService) {}

  private resolveRequestedLocale(req: Request, queryLocale: LocaleCode | undefined): LocaleCode {
    return queryLocale ?? req.locale;
  }

  @Get()
  async list(@Req() req: Request, @Query() queryRaw: Record<string, unknown>) {
    const parsed = contentPublicListQuerySchema.safeParse(queryRaw);
    if (!parsed.success) {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }

    const { limit, cursor, locale: queryLocale, ...filterFields } = parsed.data;
    const filtersParsed = contentListQuerySchema.safeParse(filterFields);
    if (!filtersParsed.success) {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(filtersParsed.error),
      });
    }

    const requestedLocale = this.resolveRequestedLocale(req, queryLocale);
    const page = await this.publicContent.listPublished(
      { limit, cursor },
      filtersParsed.data,
      requestedLocale,
      req.knowHubUserId,
    );
    return contentListResponseSchema.parse(page);
  }

  @Get(':id/related')
  async related(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) contentId: string,
    @Query('locale') localeRaw: string | undefined,
    @Query('limit') limitRaw: string | undefined,
  ) {
    const requestedLocale = this.resolveRequestedLocale(
      req,
      localeRaw !== undefined ? (localeRaw as LocaleCode) : undefined,
    );
    const limit =
      limitRaw !== undefined && limitRaw.trim().length > 0
        ? Number.parseInt(limitRaw, 10)
        : undefined;
    const data = await this.publicContent.listRelated(
      contentId,
      requestedLocale,
      req.knowHubUserId,
      limit,
    );
    return contentListResponseSchema.parse({ data, meta: { hasMore: false } });
  }

  @Get(':slug')
  async bySlug(
    @Req() req: Request,
    @Param('slug') slug: string,
    @Query('locale') localeRaw: string | undefined,
  ) {
    if (RESERVED_SLUGS.has(slug)) {
      throwContentDomainError(ErrorCode.NOT_FOUND);
    }

    const requestedLocale = this.resolveRequestedLocale(
      req,
      localeRaw !== undefined ? (localeRaw as LocaleCode) : undefined,
    );
    const detail = await this.publicContent.getBySlug(slug, requestedLocale, req.knowHubUserId);
    return contentDetailResponseSchema.parse(detail);
  }
}
