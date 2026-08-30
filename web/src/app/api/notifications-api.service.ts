import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  notificationSchema,
  type MeNotificationsQuery,
  type MeNotificationsResponse,
  type Notification,
} from '@knowhub/contracts';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import { buildQueryParams } from './build-query-params';
import { parseNotificationsPage } from './parse-notifications-page';

const AUTH_HTTP = { withCredentials: true } as const;

/**
 * `GET /me/notifications`, `POST /me/notifications/{id}/read` (docs/05-API.md §
 * Moderation (admin panel) — notification types block). No unread-count endpoint exists
 * — a caller wanting one calls `list({ unreadOnly: true, limit })` and reads `data.length`
 * / `meta.hasMore` off the same partial index the query is built for
 * (`packages/contracts/src/notifications.ts`).
 */
@Injectable({ providedIn: 'root' })
export class NotificationsApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  /**
   * Parses each row individually (`parseNotificationsPage`) rather than the page as one
   * strict document — one unrecognized `type` (web/API deploy separately; a real skew
   * window) drops just that row instead of blanking the whole inbox, and the bell reuses
   * this same call for its badge count.
   */
  list(query: MeNotificationsQuery = {}): Observable<MeNotificationsResponse> {
    const params = buildQueryParams(query);
    const url = `${this.apiBase}/v1/me/notifications`;
    return this.http
      .get<unknown>(url, { ...AUTH_HTTP, params })
      .pipe(map((raw) => parseNotificationsPage(raw)));
  }

  /** Singular, idempotent — a second call on an already-read notification is a no-op. */
  markRead(id: string): Observable<Notification> {
    const url = `${this.apiBase}/v1/me/notifications/${encodeURIComponent(id)}/read`;
    return this.http
      .post<unknown>(url, {}, AUTH_HTTP)
      .pipe(map((raw) => notificationSchema.parse(raw)));
  }
}
