import { Injectable, signal } from '@angular/core';
import type { AdminUser } from '@knowhub/contracts';

/**
 * In-memory cache of the most recently fetched `GET /admin/users` rows, keyed by `id` —
 * same posture as `ModerationQueueStore` (`../moderation`): there is no
 * `GET /admin/users/{id}` single-item read, so the detail screen reads its row from
 * here, falling back to a cursor-page walk of the list on a cold cache.
 */
@Injectable({ providedIn: 'root' })
export class AdminUsersStore {
  private readonly items = signal<ReadonlyMap<string, AdminUser>>(new Map());

  put(rows: readonly AdminUser[]): void {
    if (rows.length === 0) {
      return;
    }
    this.items.update((prev) => {
      const next = new Map(prev);
      for (const row of rows) {
        next.set(row.id, row);
      }
      return next;
    });
  }

  find(id: string): AdminUser | undefined {
    return this.items().get(id);
  }
}
