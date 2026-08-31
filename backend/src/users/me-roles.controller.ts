import { Controller, Get, Req } from '@nestjs/common';
import type { Request } from 'express';

import { meRolesResponseSchema } from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { UsersRolesService } from './users-roles.service';

/**
 * `GET /me/roles` (docs/05-API.md § Moderation (admin panel), owner ruling R1,
 * 2026-08-31) — any signed-in user's own `user_roles` values, so the apps can render
 * role-aware navigation. Own controller, top-level `me/roles` prefix — NOT `users/me`
 * (`UsersAccountController`'s prefix, a distinct namespace for account-only actions; see
 * that controller's own note, and `MeBadgesController`'s identical precedent). Read-only:
 * no writes, `UsersRolesService.listRoles` touches nothing.
 */
@Controller('me/roles')
export class MeRolesController {
  constructor(private readonly usersRoles: UsersRolesService) {}

  @Auth()
  @Get()
  async list(@Req() req: Request) {
    const roles = await this.usersRoles.listRoles(req.knowHubUserId!);
    return meRolesResponseSchema.parse({ roles });
  }
}
