import { Injectable, signal } from '@angular/core';
import type { ModerationQueueItem, ModerationTargetType } from '@knowhub/contracts';

/**
 * In-memory cache of the most recently fetched `GET /moderation/queue` rows, keyed by
 * `targetType:targetId`. There is no `GET /moderation/queue/{id}` single-item read
 * (docs/05-API.md § Moderation — the queue is list-only) — the detail/decision screen
 * reads its row from here rather than a dedicated fetch. `ModerationQueueComponent`
 * populates it on every page it loads; `ModerationDetailComponent` falls back to its own
 * re-fetch of the queue (filtered by `targetType`) when the cache is cold, e.g. a direct
 * link or a page refresh.
 */
@Injectable({ providedIn: 'root' })
export class ModerationQueueStore {
  private readonly items = signal<ReadonlyMap<string, ModerationQueueItem>>(new Map());

  put(rows: readonly ModerationQueueItem[]): void {
    if (rows.length === 0) {
      return;
    }
    this.items.update((prev) => {
      const next = new Map(prev);
      for (const row of rows) {
        next.set(cacheKey(row.targetType, row.targetId), row);
      }
      return next;
    });
  }

  remove(targetType: ModerationTargetType, targetId: string): void {
    this.items.update((prev) => {
      if (!prev.has(cacheKey(targetType, targetId))) {
        return prev;
      }
      const next = new Map(prev);
      next.delete(cacheKey(targetType, targetId));
      return next;
    });
  }

  find(targetType: ModerationTargetType, targetId: string): ModerationQueueItem | undefined {
    return this.items().get(cacheKey(targetType, targetId));
  }
}

function cacheKey(targetType: ModerationTargetType, targetId: string): string {
  return `${targetType}:${targetId}`;
}
