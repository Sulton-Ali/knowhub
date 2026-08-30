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
  Req,
} from '@nestjs/common';
import type { Request } from 'express';

import { ErrorCode } from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { Audited } from '../audit/decorators/audited.decorator';
import { zodErrorToValidationFields } from '../content/content-validation';
import { throwTaxonomyDomainError } from './taxonomy-domain.error';
import {
  adminTagsResponseSchema,
  createTagRequestSchema,
  patchTagRequestSchema,
  tagSchema,
  type CreateTagRequest,
  type PatchTagRequest,
} from './taxonomy.dto';
import { TaxonomyRepository } from './taxonomy.repository';
import { TaxonomyService } from './taxonomy.service';

@Auth('moderator')
@Controller('admin/tags')
export class TagsAdminController {
  constructor(
    private readonly taxonomy: TaxonomyService,
    private readonly repository: TaxonomyRepository,
  ) {}

  /**
   * `GET /admin/tags` (Phase 7 T12b — owner ruling 2026-08-30, same unit as
   * `CategoriesAdminController.list`). No query params — never-paginated
   * (`adminTagsResponseSchema`'s header comment in `packages/contracts`).
   */
  @Get()
  async list() {
    const data = await this.taxonomy.listAdminTags();
    return adminTagsResponseSchema.parse({ data, meta: { hasMore: false } });
  }

  private async toAdminTag(tagId: string, req: Request) {
    const row = await this.repository.findTagById(tagId);
    if (row === undefined) {
      throwTaxonomyDomainError(ErrorCode.NOT_FOUND);
    }
    const translations = await this.repository.listTagTranslations(tagId);
    return tagSchema.parse(this.taxonomy.toTagPublicItem(row, req.locale, translations));
  }

  @Audited({ action: 'tag.create', targetType: 'tag' })
  @Post()
  @HttpCode(201)
  async create(@Req() req: Request, @Body() body: CreateTagRequest) {
    const parsed = createTagRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwTaxonomyDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const row = await this.taxonomy.createTag(parsed.data);
    const translations = await this.repository.listTagTranslations(row.id);
    return tagSchema.parse(this.taxonomy.toTagPublicItem(row, req.locale, translations));
  }

  @Audited({ action: 'tag.update', targetType: 'tag', targetIdParam: 'id' })
  @Patch(':id')
  async patch(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: PatchTagRequest,
  ) {
    const parsed = patchTagRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwTaxonomyDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    await this.taxonomy.patchTag(id, parsed.data);
    return this.toAdminTag(id, req);
  }

  @Audited({ action: 'tag.delete', targetType: 'tag', targetIdParam: 'id' })
  @Delete(':id')
  @HttpCode(204)
  async delete(@Param('id', ParseUUIDPipe) id: string) {
    await this.taxonomy.deleteTag(id);
  }
}
