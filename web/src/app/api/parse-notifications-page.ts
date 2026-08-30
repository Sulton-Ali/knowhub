import {
  cursorPaginationMetaSchema,
  notificationSchema,
  type MeNotificationsResponse,
} from '@knowhub/contracts';
import { z } from 'zod';

/**
 * `GET /me/notifications` is parsed row-by-row, not as one strict page. `web/` and the
 * API deploy separately (`docs/07-DEVOPS.md`) — a real skew window exists where the API
 * has shipped a `notifications.NOTIFICATION_TYPES` member this build of `web/` does not
 * know yet (`notificationSchema`'s discriminated union rejects it outright). Failing the
 * whole page — and, through the bell's reuse of this same call, blanking the unread
 * badge too — for one row neither this teacher nor this reader can do anything about is
 * worse than dropping just that row. The ENVELOPE (`data` an array, `meta` valid) is
 * still parsed strictly: a malformed envelope is a real bug worth surfacing as an error,
 * not something to silently paper over.
 */
const notificationsEnvelopeSchema = z.object({
  data: z.array(z.unknown()),
  meta: cursorPaginationMetaSchema,
});

export function parseNotificationsPage(raw: unknown): MeNotificationsResponse {
  const envelope = notificationsEnvelopeSchema.parse(raw);
  const data = envelope.data.flatMap((row) => {
    const result = notificationSchema.safeParse(row);
    if (!result.success) {
      console.warn('KnowHub: dropped an unrecognized notification row', row, result.error);
      return [];
    }
    return [result.data];
  });
  return { data, meta: envelope.meta };
}
