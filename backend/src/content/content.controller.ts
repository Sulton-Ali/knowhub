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
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';

import { ErrorCode } from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { throwContentDomainError } from './content-domain.error';
import { zodErrorToValidationFields } from './content-validation';
import {
  contentAuthoringDetailResponseSchema,
  contentAuthoringItemSchema,
  contentMineQuerySchema,
  contentMineResponseSchema,
  createContentRequestSchema,
  localeParamSchema,
  patchContentRequestSchema,
  upsertTranslationRequestSchema,
  type CreateContentRequest,
  type PatchContentRequest,
  type UpsertTranslationRequest,
} from './content.dto';
import { ContentService } from './content.service';

@Controller('content')
export class ContentController {
  constructor(private readonly content: ContentService) {}

  @Auth('teacher')
  @Post()
  @HttpCode(201)
  async create(@Req() req: Request, @Body() body: CreateContentRequest) {
    const parsed = createContentRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const item = await this.content.createDraft(req.knowHubUserId!, parsed.data);
    return contentAuthoringItemSchema.parse(item);
  }

  @Auth('teacher')
  @Get('mine')
  async listMine(@Req() req: Request, @Query() queryRaw: Record<string, unknown>) {
    const parsedQuery = contentMineQuerySchema.safeParse(queryRaw);
    if (!parsedQuery.success) {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsedQuery.error),
      });
    }
    const page = await this.content.listMine(req.knowHubUserId!, parsedQuery.data);
    return contentMineResponseSchema.parse(page);
  }

  @Auth('teacher')
  @Get('mine/:id')
  async getAuthoringDetail(@Req() req: Request, @Param('id', ParseUUIDPipe) contentId: string) {
    const item = await this.content.getAuthoringDetail(req.knowHubUserId!, contentId);
    return contentAuthoringDetailResponseSchema.parse(item);
  }

  @Auth('teacher')
  @Patch(':id')
  async patch(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) contentId: string,
    @Body() body: PatchContentRequest,
  ) {
    const parsed = patchContentRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const item = await this.content.patchContent(req.knowHubUserId!, contentId, parsed.data);
    return contentAuthoringItemSchema.parse(item);
  }

  @Auth('teacher')
  @Put(':id/translations/:locale')
  async upsertTranslation(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) contentId: string,
    @Param('locale') localeRaw: string,
    @Body() body: UpsertTranslationRequest,
  ) {
    const localeParsed = localeParamSchema.safeParse(localeRaw);
    if (!localeParsed.success) {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'locale', code: 'INVALID_ENUM_VALUE' }],
      });
    }
    const parsed = upsertTranslationRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const item = await this.content.upsertTranslation(
      req.knowHubUserId!,
      contentId,
      localeParsed.data,
      parsed.data,
    );
    return contentAuthoringItemSchema.parse(item);
  }

  @Auth('teacher')
  @Delete(':id/translations/:locale')
  async deleteTranslation(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) contentId: string,
    @Param('locale') localeRaw: string,
  ) {
    const localeParsed = localeParamSchema.safeParse(localeRaw);
    if (!localeParsed.success) {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'locale', code: 'INVALID_ENUM_VALUE' }],
      });
    }
    const item = await this.content.deleteTranslation(
      req.knowHubUserId!,
      contentId,
      localeParsed.data,
    );
    return contentAuthoringItemSchema.parse(item);
  }

  @Auth('teacher')
  @Post(':id/submit')
  @HttpCode(200)
  async submit(@Req() req: Request, @Param('id', ParseUUIDPipe) contentId: string) {
    const item = await this.content.submit(req.knowHubUserId!, contentId);
    return contentAuthoringItemSchema.parse(item);
  }

  @Auth('moderator')
  @Post(':id/publish')
  @HttpCode(200)
  async publish(@Req() req: Request, @Param('id', ParseUUIDPipe) contentId: string) {
    const item = await this.content.publish(req.knowHubUserId!, contentId);
    return contentAuthoringItemSchema.parse(item);
  }

  @Auth('teacher')
  @Post(':id/archive')
  @HttpCode(200)
  async archive(@Req() req: Request, @Param('id', ParseUUIDPipe) contentId: string) {
    const item = await this.content.archive(req.knowHubUserId!, contentId);
    return contentAuthoringItemSchema.parse(item);
  }

  @Auth('teacher')
  @Delete(':id')
  @HttpCode(204)
  async softDelete(@Req() req: Request, @Param('id', ParseUUIDPipe) contentId: string) {
    await this.content.softDelete(req.knowHubUserId!, contentId);
  }
}
