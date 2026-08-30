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
  adminCategoriesResponseSchema,
  categoryTreeNodeSchema,
  createCategoryRequestSchema,
  patchCategoryRequestSchema,
  type CreateCategoryRequest,
  type PatchCategoryRequest,
} from './taxonomy.dto';
import { TaxonomyRepository } from './taxonomy.repository';
import { TaxonomyService } from './taxonomy.service';

@Auth('moderator')
@Controller('admin/categories')
export class CategoriesAdminController {
  constructor(
    private readonly taxonomy: TaxonomyService,
    private readonly repository: TaxonomyRepository,
  ) {}

  /**
   * `GET /admin/categories` (Phase 7 T12 — owner ruling 2026-08-30, mirrors the
   * `GET /admin/badges` precedent). No query params — the response is never-paginated
   * (`adminCategoriesResponseSchema`'s header comment in `packages/contracts`).
   */
  @Get()
  async list() {
    const data = await this.taxonomy.listAdminCategories();
    return adminCategoriesResponseSchema.parse({ data, meta: { hasMore: false } });
  }

  private async toAdminNode(categoryId: string, req: Request) {
    const row = await this.repository.findCategoryById(categoryId);
    if (row === undefined) {
      throwTaxonomyDomainError(ErrorCode.NOT_FOUND);
    }
    const translations = await this.repository.listTranslations(categoryId);
    const translationsByCategory = new Map([[categoryId, translations]]);
    return categoryTreeNodeSchema.parse(
      this.taxonomy.toTreeNode(row, req.locale, translationsByCategory, []),
    );
  }

  @Audited({ action: 'category.create', targetType: 'category' })
  @Post()
  @HttpCode(201)
  async create(@Req() req: Request, @Body() body: CreateCategoryRequest) {
    const parsed = createCategoryRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwTaxonomyDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const row = await this.taxonomy.create(parsed.data);
    const translations = await this.repository.listTranslations(row.id);
    const translationsByCategory = new Map([[row.id, translations]]);
    return categoryTreeNodeSchema.parse(
      this.taxonomy.toTreeNode(row, req.locale, translationsByCategory, []),
    );
  }

  @Audited({ action: 'category.update', targetType: 'category', targetIdParam: 'id' })
  @Patch(':id')
  async patch(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: PatchCategoryRequest,
  ) {
    const parsed = patchCategoryRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwTaxonomyDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    await this.taxonomy.patch(id, parsed.data);
    return this.toAdminNode(id, req);
  }

  @Audited({ action: 'category.delete', targetType: 'category', targetIdParam: 'id' })
  @Delete(':id')
  @HttpCode(204)
  async delete(@Param('id', ParseUUIDPipe) id: string) {
    await this.taxonomy.delete(id);
  }
}
