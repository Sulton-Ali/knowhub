import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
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
 * `{id}` is a better-auth `auth_user.id` — a plain non-empty string param, not
 * `ParseUUIDPipe` (better-auth ids are not guaranteed UUID-shaped).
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
  async grantRole(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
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
    @Param('id') id: string,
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
