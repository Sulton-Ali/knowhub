import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';

import { ErrorCode, notificationSchema, type Notification } from '@knowhub/contracts';

import { throwNotificationsDomainError } from './notifications-domain.error';
import {
  NotificationsInboxRepository,
  type NotificationRow,
} from './notifications-inbox.repository';
import { zodErrorToValidationFields } from './notifications-validation';

/**
 * `type`/`payload` are `Pick<Notification, 'type' | 'payload'>` — the SAME discriminated
 * union `packages/contracts/src/notifications.ts` defines, imported rather than
 * redeclared, so a caller passing `type: 'content.approved'` gets a compiler error if it
 * passes an `application.*` payload shape. `userId` is the recipient, never the caller's
 * own id implicitly — moderation/application tasks pass the AUTHOR's id, not the
 * moderator's.
 */
export type CreateNotificationInput = { userId: string } & Pick<Notification, 'type' | 'payload'>;

/**
 * The only writer of `notifications` rows (docs/04-DATA-MODEL.md § 9). Moderation and
 * teacher-application tasks inject this and call `create()` — never
 * `NotificationsInboxRepository.insert` directly — because this is the runtime gate for
 * "IDs and counts only, never a sentence": the DB column is a bare `jsonb` with no CHECK
 * constraint, so a caller that assembled a `payload` object by hand (rather than through
 * this method's typed input) is caught HERE, by re-parsing the full notification shape
 * through `notificationSchema` — the same schema `GET /me/notifications` validates its
 * response against — before anything reaches Postgres. `id`/`readAt`/`createdAt` in the
 * parsed draft below are placeholders that exist only to satisfy `notificationSchema`'s
 * full shape; the real values come from the DB insert (`gen_random_uuid()`, `NULL`,
 * `now()`) and are never taken from this draft.
 */
@Injectable()
export class NotificationsProducer {
  constructor(private readonly repository: NotificationsInboxRepository) {}

  async create(input: CreateNotificationInput): Promise<NotificationRow> {
    const draft = {
      id: randomUUID(),
      readAt: null,
      createdAt: new Date().toISOString(),
      type: input.type,
      payload: input.payload,
    };
    const parsed = notificationSchema.safeParse(draft);
    if (!parsed.success) {
      throwNotificationsDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: zodErrorToValidationFields(parsed.error),
      });
    }

    return this.repository.insert({
      userId: input.userId,
      type: parsed.data.type,
      payload: parsed.data.payload,
    });
  }
}
