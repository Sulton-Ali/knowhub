import type { ModerationTargetType, Notification } from '@knowhub/contracts';

/**
 * `payload` carries IDs and counts only, never a sentence — the API is deliberately mute
 * about the message text (docs/05-API.md § Notification `payload` shapes: "The client
 * composes the display sentence from its own translation files, keyed by `type`"). This
 * function is the client-side composition: it turns one notification into the Transloco
 * key its message lives at, plus the raw `targetType` the caller still needs to translate
 * itself (`notifications.targetType.<value>`) before interpolating it — kept as the raw
 * enum value, not a pre-built key, so this stays a pure lookup a Transloco instance is
 * never needed to test.
 */
export type NotificationMessage = {
  key: string;
  targetType?: ModerationTargetType;
};

export function resolveNotificationMessage(notification: Notification): NotificationMessage {
  switch (notification.type) {
    case 'content.approved':
    case 'content.rejected':
    case 'content.changes_requested':
      return {
        key: `notifications.message.${notification.type}`,
        targetType: notification.payload.targetType,
      };
    case 'application.approved':
    case 'application.rejected':
      return { key: `notifications.message.${notification.type}` };
  }
}
