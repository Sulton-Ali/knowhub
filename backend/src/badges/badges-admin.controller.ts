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

import {
  ErrorCode,
  adminBadgesQuerySchema,
  adminBadgesResponseSchema,
  badgeDefinitionSchema,
  createBadgeRequestSchema,
  patchBadgeRequestSchema,
} from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { Audited } from '../audit/decorators/audited.decorator';
import { throwBadgesDomainError } from './badges-domain.error';
import { zodErrorToValidationFields } from './badges-validation';
import { BadgesService } from './badges.service';

/**
 * `GET`/`POST`/`PATCH`/`DELETE /admin/badges` (docs/05-API.md § Moderation (admin
 * panel)). `GET` was added by an owner ruling (2026-08-30, Phase 7 T8) after
 * `CategoriesAdminController`/`TagsAdminController`'s no-`GET` precedent was set — those
 * two still carry only the three write verbs the doc names for their row; `/admin/badges`
 * now has its own `GET` row instead. All create/patch/delete logic — slug collision, the
 * `pointsReward` nonnegative backstop, the translations-required gate, `BADGE_IN_USE` on
 * delete — plus the list's cursor pagination live in `BadgesService`; this controller
 * only validates the request and maps the result onto the contract.
 */
@Auth('moderator')
@Controller('admin/badges')
export class BadgesAdminController {
  constructor(private readonly badges: BadgesService) {}

  @Get()
  async list(@Req() req: Request, @Query() queryRaw: Record<string, unknown>) {
    const parsed = adminBadgesQuerySchema.safeParse(queryRaw);
    if (!parsed.success) {
      throwBadgesDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const page = await this.badges.listAdminBadges(parsed.data, req.locale);
    return adminBadgesResponseSchema.parse(page);
  }

  @Audited({ action: 'badge.create', targetType: 'badge' })
  @Post()
  @HttpCode(201)
  async create(@Req() req: Request, @Body() body: unknown) {
    const parsed = createBadgeRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwBadgesDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const result = await this.badges.createBadge(parsed.data, req.locale);
    return badgeDefinitionSchema.parse(result);
  }

  @Audited({ action: 'badge.update', targetType: 'badge', targetIdParam: 'id' })
  @Patch(':id')
  async patch(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const parsed = patchBadgeRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwBadgesDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const result = await this.badges.patchBadge(id, parsed.data, req.locale);
    return badgeDefinitionSchema.parse(result);
  }

  @Audited({ action: 'badge.delete', targetType: 'badge', targetIdParam: 'id' })
  @Delete(':id')
  @HttpCode(204)
  async delete(@Param('id', ParseUUIDPipe) id: string) {
    await this.badges.deleteBadge(id);
  }
}
