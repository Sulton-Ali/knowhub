import { Controller, Get, Query } from '@nestjs/common';

import { ErrorCode, auditLogQuerySchema, auditLogResponseSchema } from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { zodErrorToValidationFields } from '../content/content-validation';
import { throwAdminDomainError } from './admin-domain.error';
import { AdminAuditLogService } from './admin-audit-log.service';

/** `GET /admin/audit-log` (docs/05-API.md § Moderation (admin panel), super_admin). */
@Auth('super_admin')
@Controller('admin/audit-log')
export class AdminAuditLogController {
  constructor(private readonly auditLog: AdminAuditLogService) {}

  @Get()
  async list(@Query() queryRaw: Record<string, unknown>) {
    const parsed = auditLogQuerySchema.safeParse(queryRaw);
    if (!parsed.success) {
      throwAdminDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const page = await this.auditLog.list(parsed.data);
    return auditLogResponseSchema.parse(page);
  }
}
