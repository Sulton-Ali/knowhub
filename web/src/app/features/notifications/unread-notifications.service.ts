import { inject, Injectable, signal } from '@angular/core';

import { NotificationsApiService } from '../../api/notifications-api.service';

/** Past this, the badge just reads "9+" — see `NotificationBellComponent#unreadDisplay`. */
export const UNREAD_FETCH_LIMIT = 10;

/**
 * Shared unread-notification count — one instance (`providedIn: 'root'`, same house
 * pattern as `AuthSessionService`) read by `NotificationBellComponent` and mutated by
 * `NotificationsListComponent`, so marking a row read on `/notifications` updates the
 * header badge immediately instead of waiting for a reload.
 *
 * There is no unread-count endpoint (`packages/contracts/src/notifications.ts`), so
 * `count` is derived: `GET /me/notifications?unreadOnly=true&limit=10`, and `decrement()`
 * — called after a successful mark-read — is a cheap local correction rather than a
 * second round trip (the smaller coherent shape: a full `refresh()` after every mark-read
 * would also be correct, but costs a request the client already knows the answer to).
 */
@Injectable({ providedIn: 'root' })
export class UnreadNotificationsService {
  private readonly api = inject(NotificationsApiService);

  /** `null` until the first successful fetch (or after a failed one) — never a fabricated 0. */
  readonly count = signal<number | null>(null);

  refresh(): void {
    this.api.list({ unreadOnly: true, limit: UNREAD_FETCH_LIMIT }).subscribe({
      next: (page) => this.count.set(page.data.length),
      error: () => this.count.set(null),
    });
  }

  /** No-op while `count` is unknown (`null`) — there is nothing to correct yet. */
  decrement(): void {
    this.count.update((current) => (current === null ? current : Math.max(0, current - 1)));
  }
}
