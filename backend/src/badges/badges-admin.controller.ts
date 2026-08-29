import {
  Body,
  Controller,
  Delete,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';

import {
  ErrorCode,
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
 * `POST`/`PATCH`/`DELETE /admin/badges` (docs/05-API.md § Moderation (admin panel), row
 * "`POST`/`PATCH`/`DELETE` `/admin/categories`, `/admin/tags`, `/admin/badges` —
 * moderator"). Mirrors `CategoriesAdminController`/`TagsAdminController` exactly: no
 * `GET` — the doc names only the three write verbs for this row, same as its two
 * siblings, so none is added here (`08-AI-WORKFLOW.md` § Ask, don't guess). All
 * create/patch/delete logic — slug collision, the `pointsReward` nonnegative backstop,
 * the translations-required gate, `BADGE_IN_USE` on delete — lives in `BadgesService`;
 * this controller only validates the request and maps the result onto the contract.
 */
@Auth('moderator')
@Controller('admin/badges')
export class BadgesAdminController {
  constructor(private readonly badges: BadgesService) {}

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
