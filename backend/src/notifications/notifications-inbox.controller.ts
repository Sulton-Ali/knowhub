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
  markNotificationReadRequestSchema,
  meNotificationsQuerySchema,
  meNotificationsResponseSchema,
  notificationSchema,
} from '@knowhub/contracts';

import { Auth } from '../auth/decorators/auth.decorator';
import { NotificationsInboxService } from './notifications-inbox.service';
import { throwNotificationsDomainError } from './notifications-domain.error';
import { zodErrorToValidationFields } from './notifications-validation';

/**
 * `GET /me/notifications` · `POST /me/notifications/{id}/read` (docs/05-API.md §
 * Moderation (admin panel)). Own `me/notifications` prefix — the same top-level `/me/*`
 * namespace pattern `MeBadgesController` uses, not nested under `UsersAccountController`.
 */
@Controller('me/notifications')
export class MeNotificationsController {
  constructor(private readonly notifications: NotificationsInboxService) {}

  @Auth()
  @Get()
  async list(@Req() req: Request, @Query() queryRaw: Record<string, unknown>) {
    const parsed = meNotificationsQuerySchema.safeParse(queryRaw);
    if (!parsed.success) {
      throwNotificationsDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const page = await this.notifications.listMyNotifications(req.knowHubUserId!, parsed.data);
    return meNotificationsResponseSchema.parse(page);
  }

  @Auth()
  @Post(':id/read')
  @HttpCode(200)
  async markRead(
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) notificationId: string,
    @Body() body: unknown,
  ) {
    const parsed = markNotificationReadRequestSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throwNotificationsDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }
    const updated = await this.notifications.markRead(req.knowHubUserId!, notificationId);
    return notificationSchema.parse(updated);
  }
}
