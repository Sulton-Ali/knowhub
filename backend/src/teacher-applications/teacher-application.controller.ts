import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import type { Request } from 'express';

import {
  ErrorCode,
  applyTeacherRequestSchema,
  meTeacherApplicationSchema,
  teacherApplicationSchema,
} from '@knowhub/contracts';

import { Audited } from '../audit/decorators/audited.decorator';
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

  /**
   * `@Audited({ action: 'teacher.applied', ... })` — no `targetIdParam`: this route has no
   * `:id`, the new application's id only exists once the handler returns it. Same shape
   * `BadgesAdminController#create`'s `@Audited({ action: 'badge.create', ... })` already
   * uses for a create with no route id — `target_id` is `null`, and the response body
   * (the created `TeacherApplication`, including its `id`) lands in the audit row's
   * `after` instead. `teacher.applied` sits in the same `teacher.` namespace, same
   * past-participle shape, as this application's own decide-step sibling,
   * `@Audited({ action: 'teacher.verified', ... })` on
   * `ModerationApplicationsController#decide` — that action name, per that controller's
   * own header comment, was pulled from `docs/04-DATA-MODEL.md` § 9's audit-log example
   * row (`"role.granted, content.published, teacher.verified…"`); this decorator extends
   * that SAME lifecycle with its first step rather than starting a second, differently-
   * shaped name (`teacher_application.submitted`) for one target type.
   */
  @Auth()
  @Audited({ action: 'teacher.applied', targetType: 'teacher_application' })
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
