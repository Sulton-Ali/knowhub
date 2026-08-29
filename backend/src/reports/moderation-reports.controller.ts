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
  reportSchema,
  reportsQuerySchema,
  reportsResponseSchema,
  resolveReportRequestSchema,
} from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { Audited } from '../audit/decorators/audited.decorator';
import { throwReportsDomainError } from './reports-domain.error';
import { zodErrorToValidationFields } from './reports-validation';
import { ReportsService } from './reports.service';

/**
 * `GET /moderation/reports` · `POST /moderation/reports/{id}/resolve` (docs/05-API.md §
 * Moderation (admin panel)). Both moderator-only — the `POST /reports` filing endpoint
 * lives on its own `ReportsController` under `/reports`, open to any authenticated user.
 */
@Controller('moderation/reports')
export class ModerationReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Auth('moderator')
  @Get()
  async list(@Query() queryRaw: Record<string, unknown>) {
    const parsed = reportsQuerySchema.safeParse(queryRaw);
    if (!parsed.success) {
      throwReportsDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const page = await this.reports.listForModerator(parsed.data);
    return reportsResponseSchema.parse(page);
  }

  @Auth('moderator')
  @Audited({ action: 'report.resolve', targetType: 'report', targetIdParam: 'id' })
  @Post(':id/resolve')
  @HttpCode(200)
  async resolve(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) reportId: string,
    @Body() body: unknown,
  ) {
    const parsed = resolveReportRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwReportsDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const report = await this.reports.resolve(req.knowHubUserId!, reportId, parsed.data);
    return reportSchema.parse(report);
  }
}
