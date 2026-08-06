import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';

import { ErrorCode } from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { throwLibraryDomainError } from './library-domain.error';
import {
  createLibraryItemRequestSchema,
  libraryDetailResponseSchema,
  libraryListQuerySchema,
  libraryListResponseSchema,
  libraryPublicListQuerySchema,
  patchLibraryItemRequestSchema,
  type CreateLibraryItemRequest,
  type PatchLibraryItemRequest,
} from './library.dto';
import { parseOptionalQueryLocale, zodErrorToValidationFields } from './library-validation';
import { LibraryService } from './library.service';

@Controller('library')
export class LibraryController {
  constructor(private readonly library: LibraryService) {}

  private resolveRequestedLocale(
    req: Request,
    queryLocale: ReturnType<typeof parseOptionalQueryLocale>,
  ) {
    return queryLocale ?? req.locale;
  }

  @Public()
  @Get()
  async list(@Req() req: Request, @Query() queryRaw: Record<string, unknown>) {
    const parsed = libraryPublicListQuerySchema.safeParse(queryRaw);
    if (!parsed.success) {
      throwLibraryDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }

    const { limit, cursor, locale: queryLocale, ...filterFields } = parsed.data;
    const filtersParsed = libraryListQuerySchema.safeParse(filterFields);
    if (!filtersParsed.success) {
      throwLibraryDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(filtersParsed.error),
      });
    }

    const requestedLocale = this.resolveRequestedLocale(req, queryLocale);
    const page = await this.library.listPublished(
      { limit, cursor },
      filtersParsed.data,
      requestedLocale,
    );
    return libraryListResponseSchema.parse(page);
  }

  @Public()
  @Get(':id')
  async getById(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) libraryItemId: string,
    @Query('locale') localeRaw: string | undefined,
  ) {
    const requestedLocale = this.resolveRequestedLocale(req, parseOptionalQueryLocale(localeRaw));
    const detail = await this.library.getPublishedById(libraryItemId, requestedLocale);
    return libraryDetailResponseSchema.parse(detail);
  }

  @Auth('teacher')
  @Post()
  @HttpCode(201)
  async create(@Req() req: Request, @Body() body: CreateLibraryItemRequest) {
    const parsed = createLibraryItemRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwLibraryDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const detail = await this.library.createSubmission(req.knowHubUserId!, parsed.data);
    return libraryDetailResponseSchema.parse(detail);
  }

  @Patch(':id')
  async patch(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) libraryItemId: string,
    @Body() body: Record<string, unknown>,
  ) {
    const bodyForSchema = { ...body };
    delete bodyForSchema['status'];
    const parsed = patchLibraryItemRequestSchema.safeParse(bodyForSchema);
    if (!parsed.success) {
      throwLibraryDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const detail = await this.library.patchItem(
      req.knowHubUserId!,
      libraryItemId,
      parsed.data as PatchLibraryItemRequest,
      body,
      req.locale,
    );
    return libraryDetailResponseSchema.parse(detail);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Req() req: Request, @Param('id', ParseUUIDPipe) libraryItemId: string) {
    await this.library.softDeleteItem(req.knowHubUserId!, libraryItemId);
  }
}
