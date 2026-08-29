import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull, lt, or, sql } from 'drizzle-orm';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { notifications } from '../db/schema/notifications.schema';

export type NotificationRow = typeof notifications.$inferSelect;

export type InsertNotificationInput = {
  userId: string;
  type: string;
  /** Already validated by `NotificationsProducer` against `notificationSchema` — this
   * repository does not re-check shape, same division of labour as every other
   * repository/service pair in this repo (`docs/04-DATA-MODEL.md` § 9: "the DB check is
   * convention-level" — there is no DB-level shape check at all here, the service is the
   * only gate). */
  payload: Record<string, unknown>;
};

export type ListNotificationsCursor = { createdAt: Date; id: string };

export type ListNotificationsParams = {
  userId: string;
  /** Row count to fetch — callers pass `limit + 1` to detect `hasMore`, same convention
   * as `LibraryRepository.listPublishedPublic`. */
  limit: number;
  after?: ListNotificationsCursor;
  unreadOnly?: boolean;
};

/**
 * The in-app notifications sub-domain's only DB access (docs/04-DATA-MODEL.md § 9 —
 * `notifications`). `notifications_unread` is a partial index on
 * `(user_id, created_at DESC) WHERE read_at IS NULL` — `listForUser` with
 * `unreadOnly: true` filters on exactly those two leading predicates (`user_id =`,
 * `read_at IS NULL`) and orders by `created_at DESC` first, so the planner can use it
 * (verified with `EXPLAIN` against the dev DB — see `notifications-inbox.integration.test.ts`
 * header comment for the plan). The plain (non-unread) list has no dedicated index — the
 * data model only defines `notifications_unread` — so it falls back to a `user_id`
 * filter over the primary key; that is accepted, not a gap this task adds an index for.
 */
@Injectable()
export class NotificationsInboxRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  async insert(input: InsertNotificationInput): Promise<NotificationRow> {
    const [row] = await this.dbClient.db
      .insert(notifications)
      .values({
        userId: input.userId,
        type: input.type,
        payload: input.payload,
      })
      .returning();
    if (!row) {
      throw new Error('notifications insert returned no row');
    }
    return row;
  }

  async listForUser(params: ListNotificationsParams): Promise<NotificationRow[]> {
    const whereParts = [eq(notifications.userId, params.userId)];

    if (params.unreadOnly === true) {
      whereParts.push(isNull(notifications.readAt));
    }

    if (params.after !== undefined) {
      const cursorFilter = or(
        lt(notifications.createdAt, params.after.createdAt),
        and(
          eq(notifications.createdAt, params.after.createdAt),
          lt(notifications.id, params.after.id),
        ),
      );
      if (cursorFilter !== undefined) {
        whereParts.push(cursorFilter);
      }
    }

    return this.dbClient.db
      .select()
      .from(notifications)
      .where(and(...whereParts))
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(params.limit);
  }

  /**
   * Marks a notification read — scoped to `userId` in the `WHERE`, never just `id`
   * (cross-user isolation is enforced here, not re-derived by the caller). Idempotent:
   * `COALESCE(read_at, now())` leaves an already-read row's `read_at` untouched on a
   * second call rather than bumping it forward. Returns `undefined` when no row matches
   * — either the id does not exist or it belongs to a different user; the service maps
   * both to `404 NOT_FOUND` (docs task: "marking another user's id = NOT_FOUND per repo
   * convention" — existence-opaque, same posture as `attempts`/`certificates` reads).
   */
  async markRead(params: { userId: string; id: string }): Promise<NotificationRow | undefined> {
    const [row] = await this.dbClient.db
      .update(notifications)
      .set({ readAt: sql`coalesce(${notifications.readAt}, now())` })
      .where(and(eq(notifications.id, params.id), eq(notifications.userId, params.userId)))
      .returning();
    return row;
  }
}
