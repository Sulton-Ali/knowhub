import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import type { Request } from 'express';

import {
  ErrorCode,
  applyTeacherRequestSchema,
  meTeacherApplicationSchema,
  teacherApplicationSchema,
} from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { throwTeacherApplicationsDomainError } from './teacher-applications-domain.error';
import { zodErrorToValidationFields } from './teacher-applications-validation';
import { TeacherApplicationsService } from './teacher-applications.service';

/**
 * `POST /me/teacher-application`, `GET /me/teacher-application` (docs/05-API.md §
 * Moderation — apply). `@Auth()` with no role argument — a valid session only, no
 * `teacher`/`moderator` gate — is deliberate: the bar's first step is "a student applies
 * to teach", so any plain authenticated user must reach this handler.
 */
@Controller('me/teacher-application')
export class TeacherApplicationController {
  constructor(private readonly teacherApplications: TeacherApplicationsService) {}

  @Auth()
  @Post()
  async apply(@Req() req: Request, @Body() body: unknown) {
    const parsed = applyTeacherRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwTeacherApplicationsDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const application = await this.teacherApplications.apply(req.knowHubUserId!, parsed.data);
    return teacherApplicationSchema.parse(application);
  }

  /** `GET /me/teacher-application` (owner ruling, 2026-08-29) — the caller's latest
   * application, narrowed to `meTeacherApplicationSchema`. `404 NOT_FOUND` when the
   * caller has never applied. */
  @Auth()
  @Get()
  async getMine(@Req() req: Request) {
    const application = await this.teacherApplications.getMyLatestApplication(req.knowHubUserId!);
    return meTeacherApplicationSchema.parse(application);
  }
}
