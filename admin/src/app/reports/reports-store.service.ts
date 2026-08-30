import { Injectable, signal } from '@angular/core';
import type { Report } from '@knowhub/contracts';

/**
 * In-memory cache of the most recently fetched `GET /moderation/reports` rows, keyed by
 * `id` — same posture as `ModerationQueueStore` (`../moderation`) and
 * `TeacherApplicationsStore` (`../teacher-applications`): there is no
 * `GET /moderation/reports/{id}` single-item read.
 */
@Injectable({ providedIn: 'root' })
export class ReportsStore {
  private readonly items = signal<ReadonlyMap<string, Report>>(new Map());

  put(rows: readonly Report[]): void {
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

  find(id: string): Report | undefined {
    return this.items().get(id);
  }
}
