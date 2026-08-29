import {
  Body,
  Controller,
  Delete,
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
  adminUserSchema,
  adminUsersQuerySchema,
  adminUsersResponseSchema,
  grantUserRoleRequestSchema,
  revokeUserRoleQuerySchema,
} from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { Audited } from '../audit/decorators/audited.decorator';
import { zodErrorToValidationFields } from '../content/content-validation';
import { throwAdminDomainError } from './admin-domain.error';
import { AdminUsersService } from './admin-users.service';

/**
 * `GET /admin/users` · `POST /admin/users/{id}/roles` · `DELETE
 * /admin/users/{id}/roles` (docs/05-API.md § Moderation (admin panel), super_admin).
 * `{id}` is a better-auth `auth_user.id`, and every one of those IS UUID-shaped:
 * `create-better-auth.ts` overrides `generateId` to `randomUUID()` for every
 * better-auth model, not just some, and `audit_log.target_id` (the same id, written on
 * every grant/revoke) is a `uuid` column. `ParseUUIDPipe` on the two write routes below
 * is therefore the correct validation, not a loosening of it — a malformed `{id}` is a
 * `400 VALIDATION_FAILED`, not a `404` that would only coincidentally look like a
 * not-found lookup.
 */
@Auth('super_admin')
@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly adminUsers: AdminUsersService) {}

  @Get()
  async list(@Query() queryRaw: Record<string, unknown>) {
    const parsed = adminUsersQuerySchema.safeParse(queryRaw);
    if (!parsed.success) {
      throwAdminDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const page = await this.adminUsers.listUsers(parsed.data);
    return adminUsersResponseSchema.parse(page);
  }

  @Audited({ action: 'admin.role.grant', targetType: 'user', targetIdParam: 'id' })
  @Post(':id/roles')
  @HttpCode(200)
  async grantRole(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const parsed = grantUserRoleRequestSchema.safeParse(body);
    if (!parsed.success) {
      throwAdminDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const updated = await this.adminUsers.grantRole(req, req.knowHubUserId!, id, parsed.data.role);
    return adminUserSchema.parse(updated);
  }

  @Audited({ action: 'admin.role.revoke', targetType: 'user', targetIdParam: 'id' })
  @Delete(':id/roles')
  @HttpCode(200)
  async revokeRole(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() queryRaw: Record<string, unknown>,
  ) {
    const parsed = revokeUserRoleQuerySchema.safeParse(queryRaw);
    if (!parsed.success) {
      throwAdminDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const updated = await this.adminUsers.revokeRole(req, req.knowHubUserId!, id, parsed.data.role);
    return adminUserSchema.parse(updated);
  }
}
