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
  decideTeacherApplicationRequestSchema,
  teacherApplicationSchema,
  teacherApplicationsQuerySchema,
  teacherApplicationsResponseSchema,
} from '@knowhub/contracts';

import { Audited } from '../audit/decorators/audited.decorator';
import { Auth } from '../auth/decorators/auth.decorator';
import { throwTeacherApplicationsDomainError } from './teacher-applications-domain.error';
import { zodErrorToValidationFields } from './teacher-applications-validation';
import { TeacherApplicationsService } from './teacher-applications.service';

/**
 * `GET /moderation/applications`, `POST /moderation/applications/{id}/decide`
 * (docs/05-API.md § Moderation (admin panel)) — moderator only. `decide`'s
 * `@Audited({ action: 'teacher.verified', ... })` action name comes from
 * `docs/04-DATA-MODEL.md` § 9's own audit-log example row (`"role.granted,
 * content.published, teacher.verified…"`); a `rejected` decision reuses the SAME action
 * name rather than a second `teacher.rejected` string the doc never names — the audit
 * row's `after` payload (the full decided `TeacherApplication`, including `status`) is
 * how a reader tells the two outcomes apart, the same way `content.*`'s single
 * `@Audited` per lifecycle method already relies on `after` for detail.
 */
@Controller('moderation/applications')
export class ModerationApplicationsController {
  constructor(private readonly teacherApplications: TeacherApplicationsService) {}

  @Auth('moderator')
  @Get()
  async list(@Query() queryRaw: Record<string, unknown>) {
    const parsed = teacherApplicationsQuerySchema.safeParse(queryRaw);
    if (!parsed.success) {
      throwTeacherApplicationsDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const page = await this.teacherApplications.list(parsed.data);
    return teacherApplicationsResponseSchema.parse(page);
  }

  @Auth('moderator')
  @Audited({ action: 'teacher.verified', targetType: 'teacher_application', targetIdParam: 'id' })
  @Post(':id/decide')
  @HttpCode(200)
  async decide(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const parsed = decideTeacherApplicationRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwTeacherApplicationsDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const application = await this.teacherApplications.decide(id, req.knowHubUserId!, parsed.data);
    return teacherApplicationSchema.parse(application);
  }
}
