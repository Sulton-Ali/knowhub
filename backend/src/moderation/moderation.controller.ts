import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';

import {
  ErrorCode,
  moderationApproveRequestSchema,
  moderationQueueQuerySchema,
  moderationRejectRequestSchema,
  moderationTargetTypeSchema,
  type ModerationQueueQuery,
} from '@knowhub/contracts';

import { Audited } from '../audit/decorators/audited.decorator';
import { Auth } from '../auth/decorators/auth.decorator';
import { throwModerationDomainError } from './moderation-domain.error';
import { zodErrorToValidationFields } from './moderation-validation';
import { ModerationService } from './moderation.service';

@Controller('moderation')
@Auth('moderator')
export class ModerationController {
  constructor(private readonly moderation: ModerationService) {}

  @Get('queue')
  async getQueue(@Query() queryRaw: Record<string, unknown>) {
    const parsed = moderationQueueQuerySchema.safeParse(queryRaw);
    if (!parsed.success) {
      throwModerationDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    return this.moderation.getQueue(parsed.data as ModerationQueueQuery);
  }

  @Get('content/:id/diff')
  async getContentDiff(@Param('id', ParseUUIDPipe) contentId: string) {
    return this.moderation.getContentDiff(contentId);
  }

  @Get(':targetType/:id')
  async getDetail(
    @Param('targetType') targetTypeRaw: string,
    @Param('id', ParseUUIDPipe) targetId: string,
  ) {
    const targetType = this.parseTargetType(targetTypeRaw);
    return this.moderation.getDetail(targetType, targetId);
  }

  @Post(':targetType/:id/approve')
  @HttpCode(200)
  @Audited({
    action: 'moderation.approve',
    targetType: 'moderation_decision',
    targetIdParam: 'id',
  })
  async approve(
    @Req() req: Request,
    @Param('targetType') targetTypeRaw: string,
    @Param('id', ParseUUIDPipe) targetId: string,
    @Body() body: unknown,
  ) {
    const targetType = this.parseTargetType(targetTypeRaw);
    const parsedBody = moderationApproveRequestSchema.safeParse(body);
    if (!parsedBody.success) {
      throwModerationDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsedBody.error),
      });
    }
    return this.moderation.approve(req.knowHubUserId!, targetType, targetId);
  }

  @Post(':targetType/:id/reject')
  @HttpCode(200)
  @Audited({
    action: 'moderation.reject',
    targetType: 'moderation_decision',
    targetIdParam: 'id',
  })
  async reject(
    @Req() req: Request,
    @Param('targetType') targetTypeRaw: string,
    @Param('id', ParseUUIDPipe) targetId: string,
    @Body() body: unknown,
  ) {
    const targetType = this.parseTargetType(targetTypeRaw);
    const parsedBody = moderationRejectRequestSchema.safeParse(body);
    if (!parsedBody.success) {
      throwModerationDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsedBody.error),
      });
    }
    return this.moderation.reject(
      req.knowHubUserId!,
      targetType,
      targetId,
      parsedBody.data.decision,
      parsedBody.data.reason,
    );
  }

  private parseTargetType(raw: string) {
    const parsed = moderationTargetTypeSchema.safeParse(raw);
    if (!parsed.success) {
      throwModerationDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'targetType', code: 'INVALID_ENUM_VALUE' }],
      });
    }
    return parsed.data;
  }
}
