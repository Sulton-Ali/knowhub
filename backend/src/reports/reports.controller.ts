import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';

import { ErrorCode, createReportRequestSchema, reportSchema } from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { throwReportsDomainError } from './reports-domain.error';
import { zodErrorToValidationFields } from './reports-validation';
import { ReportsService } from './reports.service';

/**
 * `POST /reports` (docs/05-API.md § Moderation (admin panel)). Any authenticated user may
 * file a report against a piece of content — no role requirement beyond a valid session,
 * unlike the `/moderation/reports` pair (`ModerationReportsController`), which is
 * moderator-only.
 */
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Auth()
  @Post()
  @HttpCode(201)
  async create(@Req() req: Request, @Body() body: unknown) {
    const parsed = createReportRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwReportsDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const report = await this.reports.fileReport(req.knowHubUserId!, parsed.data);
    return reportSchema.parse(report);
  }
}
