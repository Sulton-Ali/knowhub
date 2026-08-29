import { Controller, Get } from '@nestjs/common';

import { adminStatsResponseSchema } from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { AdminStatsService } from './admin-stats.service';

/** `GET /admin/stats` (docs/05-API.md § Moderation (admin panel), moderator — a
 * super_admin also satisfies `moderator`, `AuthzService.satisfiesRoleRequirement`). */
@Auth('moderator')
@Controller('admin/stats')
export class AdminStatsController {
  constructor(private readonly stats: AdminStatsService) {}

  @Get()
  async get() {
    const stats = await this.stats.getStats();
    return adminStatsResponseSchema.parse(stats);
  }
}
