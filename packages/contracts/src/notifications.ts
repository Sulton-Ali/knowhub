import { z } from 'zod';

import { cursorPaginationMetaSchema } from './cursor-pagination.js';
import { moderationTargetTypeSchema } from './moderation.js';

/**
 * `GET /me/notifications`, `POST /me/notifications/{id}/read` (docs/05-API.md §
 * Moderation (admin panel) — notification types block; `04-DATA-MODEL.md` § 9 —
 * `notifications`).
 *
 * `payload` holds IDs and counts only, never a sentence (`04-DATA-MODEL.md` § 9: "The
 * client composes the message from its own translation files"). Modelled as a
 * discriminated union on `type`, one member per MVP type (owner-scoped list, task text)
 * — the same pattern `leaderboardQuerySchema` (`scoring.ts`) uses for a value that
 * changes the shape of the rest of the object.
 */
export const NOTIFICATION_TYPES = [
  'content.approved',
  'content.rejected',
  'content.changes_requested',
  'application.approved',
  'application.rejected',
] as const;
export const notificationTypeSchema = z.enum(NOTIFICATION_TYPES);
export type NotificationType = z.infer<typeof notificationTypeSchema>;

const notificationCoreFields = {
  id: z.uuid(),
  readAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
};

/**
 * The `content.*` types share a payload shape: the moderation target the notification is
 * about. `targetType` reuses `moderation.ts`'s four-member union — the same set `GET
 * /moderation/queue` and `POST /reports` use — since a content notification is always
 * about one of those four tables.
 *
 * Every `payload` below is `strictObject`, not `object` — this is the one field in the
 * whole notification the schema exists to police ("IDs and counts only, never prose",
 * `04-DATA-MODEL.md` § 9); a permissive object would let a stray `message`/`reason`
 * string field through parsing unnoticed, which is exactly the leak this shape exists to
 * stop.
 */
export const notificationSchema = z.discriminatedUnion('type', [
  z.object({
    ...notificationCoreFields,
    type: z.literal('content.approved'),
    payload: z.strictObject({ targetType: moderationTargetTypeSchema, targetId: z.uuid() }),
  }),
  z.object({
    ...notificationCoreFields,
    type: z.literal('content.rejected'),
    payload: z.strictObject({ targetType: moderationTargetTypeSchema, targetId: z.uuid() }),
  }),
  z.object({
    ...notificationCoreFields,
    type: z.literal('content.changes_requested'),
    payload: z.strictObject({ targetType: moderationTargetTypeSchema, targetId: z.uuid() }),
  }),
  z.object({
    ...notificationCoreFields,
    type: z.literal('application.approved'),
    payload: z.strictObject({ applicationId: z.uuid() }),
  }),
  z.object({
    ...notificationCoreFields,
    type: z.literal('application.rejected'),
    payload: z.strictObject({ applicationId: z.uuid() }),
  }),
]);
export type Notification = z.infer<typeof notificationSchema>;

/**
 * `GET /me/notifications` query — cursor pagination plus `unreadOnly`. Flagged: the task
 * only asked for "(cursor)"; `unreadOnly` is added because `notifications_unread` is a
 * partial index ON `(user_id, created_at DESC) WHERE read_at IS NULL`
 * (`04-DATA-MODEL.md` § 9) that exists for exactly this query shape — but the filter
 * itself is a contract-layer inference, not something the doc names.
 */
export const meNotificationsQuerySchema = z.object({
  // NOT `z.coerce.boolean()` — `Boolean('false')` is `true` in JS, so naive coercion
  // would make `?unreadOnly=false` behave identically to `?unreadOnly=true`. This only
  // treats the literal string `'true'` as `true`; anything else (including `'false'`)
  // is `false`.
  unreadOnly: z
    .preprocess((value) => (typeof value === 'string' ? value === 'true' : value), z.boolean())
    .optional(),
  limit: z.coerce.number().int().optional(),
  cursor: z.string().optional(),
});
export type MeNotificationsQuery = z.infer<typeof meNotificationsQuerySchema>;

export const meNotificationsResponseSchema = z.object({
  data: z.array(notificationSchema),
  meta: cursorPaginationMetaSchema,
});
export type MeNotificationsResponse = z.infer<typeof meNotificationsResponseSchema>;

/**
 * `POST /me/notifications/{id}/read` — singular, not bulk (task: "pick the smaller
 * doc-consistent shape"). No request body; response is the updated notification with
 * `readAt` now set. A second call on an already-read notification is an idempotent
 * no-op, same posture as `POST /badges/{id}/award`'s idempotent re-award.
 */
export const markNotificationReadRequestSchema = z.strictObject({});
export type MarkNotificationReadRequest = z.infer<typeof markNotificationReadRequestSchema>;
