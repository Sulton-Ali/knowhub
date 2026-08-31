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

import {
  ErrorCode,
  contentMineDetailResponseSchema,
  moderationReviewSchema,
} from '@knowhub/contracts';

import { Audited } from '../audit/decorators/audited.decorator';
import { Auth } from '../auth/decorators/auth.decorator';
import { ModerationService } from '../moderation/moderation.service';
import { ContentMediaService } from './content-media.service';
import { throwContentDomainError } from './content-domain.error';
import { zodErrorToValidationFields } from './content-validation';
import {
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
  constructor(
    private readonly content: ContentService,
    private readonly moderation: ModerationService,
    private readonly contentMedia: ContentMediaService,
  ) {}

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
    // `gallery` is composed here, not inside `ContentService#getAuthoringDetail` — that
    // service/its private mapping functions are out of this task's file scope
    // (docs/05-API.md § Gallery: "composed in at the controller layer").
    const gallery = await this.contentMedia.hydrateGallery(contentId);
    return contentMineDetailResponseSchema.parse({ ...item, gallery });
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

  /**
   * `@Audited({ action: 'content.submitted', ... })` — the only other `content.*` action
   * name in this codebase is `docs/04-DATA-MODEL.md` § 9's audit-log example row
   * (`"role.granted, content.published, teacher.verified…"`), which shapes a `content.*`
   * action as `content.<past-participle>`; `content.submitted` follows that shape rather
   * than the CRUD-admin present-tense style (`badge.create`, `tag.update`, …), since this
   * is a teacher-authored lifecycle transition on their OWN item, not an admin write.
   * `targetIdParam: 'id'` — unlike `apply()` on `TeacherApplicationController`, this route
   * already carries `:id`, so `target_id` is the content id, not just its response body.
   * Fires on every call, first submission and resubmission after a rejection alike — the
   * handler has no branch that distinguishes them, so neither should the audit action.
   */
  @Auth('teacher')
  @Audited({ action: 'content.submitted', targetType: 'content', targetIdParam: 'id' })
  @Post(':id/submit')
  @HttpCode(200)
  async submit(@Req() req: Request, @Param('id', ParseUUIDPipe) contentId: string) {
    const item = await this.content.submit(req.knowHubUserId!, contentId);
    return contentAuthoringItemSchema.parse(item);
  }

  /**
   * Alias of `POST /moderation/content/{id}/approve` (owner ruling, 2026-08-29 — "direct
   * publish routes DELEGATE"): same URL, but routes through the moderation decide flow
   * internally so it also writes the `moderation_reviews` row, the `content.approved`
   * notification and (via `@Audited` below) the audit-log entry — not just the
   * `in_review` → `published` transition. Response is the `ModerationReview` shape
   * (docs/05-API.md § Moderation), not `ContentAuthoringItem` — see that doc section for
   * why, and re-fetch via `GET /content/mine/{id}` for the updated item.
   */
  @Auth('moderator')
  @Post(':id/publish')
  @HttpCode(200)
  @Audited({
    action: 'moderation.approve',
    targetType: 'moderation_decision',
    targetIdParam: 'id',
  })
  async publish(@Req() req: Request, @Param('id', ParseUUIDPipe) contentId: string) {
    const review = await this.moderation.approve(req.knowHubUserId!, 'content', contentId);
    return moderationReviewSchema.parse(review);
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
