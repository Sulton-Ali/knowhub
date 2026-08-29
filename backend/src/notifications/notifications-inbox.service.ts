import { Injectable } from '@nestjs/common';

import {
  ErrorCode,
  notificationSchema,
  type MeNotificationsQuery,
  type Notification,
} from '@knowhub/contracts';

import {
  buildCursorPage,
  clampCursorLimit,
  decodeCursor,
  type CursorPageResult,
} from '../http/cursor-pagination';
import { throwNotificationsDomainError } from './notifications-domain.error';
import {
  NotificationsInboxRepository,
  type ListNotificationsCursor,
  type NotificationRow,
} from './notifications-inbox.repository';

function mapNotification(row: NotificationRow): Notification {
  // `row.type`/`row.payload` come straight back out of a row `NotificationsProducer`
  // validated before insert — re-parsing here is defence in depth (a row written any
  // other way would fail loudly instead of shipping a malformed body), not the primary
  // gate.
  return notificationSchema.parse({
    id: row.id,
    type: row.type,
    payload: row.payload,
    readAt: row.readAt === null ? null : row.readAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  });
}

@Injectable()
export class NotificationsInboxService {
  constructor(private readonly repository: NotificationsInboxRepository) {}

  private decodeListCursor(cursor: string): ListNotificationsCursor {
    const payload = decodeCursor(cursor);
    const createdAtRaw = payload['createdAt'];
    const idRaw = payload['id'];
    if (typeof createdAtRaw !== 'string' || typeof idRaw !== 'string') {
      throwNotificationsDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    const createdAt = new Date(createdAtRaw);
    if (Number.isNaN(createdAt.getTime())) {
      throwNotificationsDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    return { createdAt, id: idRaw };
  }

  /** `GET /me/notifications` (docs/05-API.md § Moderation (admin panel)). `userId` is
   * always the CALLER's id — the controller reads it off the session, never off a query
   * param or body. */
  async listMyNotifications(
    userId: string,
    query: MeNotificationsQuery,
  ): Promise<CursorPageResult<Notification>> {
    const limit = clampCursorLimit(query.limit);

    let after: ListNotificationsCursor | undefined;
    if (query.cursor !== undefined && query.cursor.trim().length > 0) {
      after = this.decodeListCursor(query.cursor);
    }

    const rows = await this.repository.listForUser({
      userId,
      limit: limit + 1,
      after,
      unreadOnly: query.unreadOnly,
    });

    const rowsById = new Map(rows.map((row) => [row.id, row]));

    return buildCursorPage({
      items: rows.map(mapNotification),
      limit,
      toCursorPayload: (item) => {
        const row = rowsById.get(item.id);
        if (row === undefined) {
          throw new Error('me/notifications cursor row missing');
        }
        return { createdAt: row.createdAt.toISOString(), id: item.id };
      },
    });
  }

  /** `POST /me/notifications/{id}/read` — idempotent (a second call on an already-read
   * notification returns the same row, `read_at` unchanged). Cross-user: marking an id
   * that exists but belongs to someone else is `404 NOT_FOUND`, the same
   * existence-opaque posture `attempts`/`certificates` reads use — never `403 NOT_OWNER`
   * (task convention). */
  async markRead(userId: string, notificationId: string): Promise<Notification> {
    const row = await this.repository.markRead({ userId, id: notificationId });
    if (row === undefined) {
      throwNotificationsDomainError(ErrorCode.NOT_FOUND);
    }
    return mapNotification(row);
  }
}
