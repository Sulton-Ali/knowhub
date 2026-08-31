import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import type { Notification } from '@knowhub/contracts';
import { firstValueFrom } from 'rxjs';

import { knowhubApiErrorCode } from '../../api/knowhub-api-error';
import { NotificationsApiService } from '../../api/notifications-api.service';
import { resolveNotificationMessage } from './notification-message';
import { UnreadNotificationsService } from './unread-notifications.service';

type MarkReadState = { pending: boolean; errorCode: string | null };
const IDLE_MARK_READ: MarkReadState = { pending: false, errorCode: null };

/**
 * `/notifications` (docs/05-API.md § Moderation (admin panel) — `GET /me/notifications` ·
 * `POST /me/notifications/{id}/read`). Authenticated, `notificationsSessionGuard`-gated,
 * client-rendered like `/profile` and `/author/**` — this is `req.knowHubUserId`-scoped
 * state, never a shell worth prerendering or SSR-ing.
 *
 * `payload` is IDs and counts only (`04-DATA-MODEL.md` § 9); every row's message is
 * composed here from `resolveNotificationMessage` plus this component's own translation
 * files, never a server-provided sentence.
 */
@Component({
  selector: 'app-notifications-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, DatePipe],
  template: `
    <header class="mb-8">
      <h1 class="text-3xl font-semibold tracking-tight text-ink">
        {{ 'notifications.title' | transloco }}
      </h1>
      <p class="text-muted">{{ 'notifications.subtitle' | transloco }}</p>
    </header>

    @if (loading()) {
      <p class="text-sm text-muted">{{ 'content.loading' | transloco }}</p>
    } @else if (errorCode()) {
      <p class="rounded-control border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
        {{ 'errors.' + errorCode() | transloco }}
      </p>
    } @else if (notifications().length === 0) {
      <div
        class="flex flex-col items-center gap-3 rounded-card border border-border bg-surface px-6 py-16 text-center"
        data-testid="notifications-empty"
      >
        <span
          class="flex h-12 w-12 items-center justify-center rounded-full border border-border text-faint"
          aria-hidden="true"
        >
          <svg width="22" height="22" viewBox="0 0 20 20" fill="none">
            <path
              d="M10 3 C7 3 5.5 5 5.5 7.5 V10 L4 13 H16 L14.5 10 V7.5 C14.5 5 13 3 10 3 Z"
              stroke="currentColor"
              stroke-width="1.5"
            />
            <path
              d="M8.5 15.5 C8.5 16.3 9.2 17 10 17 C10.8 17 11.5 16.3 11.5 15.5"
              stroke="currentColor"
              stroke-width="1.5"
            />
          </svg>
        </span>
        <p class="text-sm font-semibold text-ink">{{ 'notifications.empty' | transloco }}</p>
        <p class="text-sm text-muted">{{ 'notifications.emptyHint' | transloco }}</p>
      </div>
    } @else {
      <ul class="divide-y divide-subtle rounded-card border border-border bg-surface">
        @for (row of notifications(); track row.id) {
          <li
            class="flex flex-wrap items-start justify-between gap-3 px-4 py-4"
            [class.bg-page]="row.readAt === null"
            data-testid="notification-row"
          >
            <div>
              <p
                class="text-sm text-ink"
                [class.font-semibold]="row.readAt === null"
                data-testid="notification-message"
              >
                {{ messageKey(row) | transloco: messageParams(row) }}
              </p>
              <p class="mt-1 text-xs text-faint" data-testid="notification-date">
                {{ row.createdAt | date: 'medium' }}
              </p>
              @if (markReadState(row.id).errorCode; as markReadErrorCode) {
                <p class="mt-1 text-xs text-red-700">
                  {{ 'errors.' + markReadErrorCode | transloco }}
                </p>
              }
            </div>
            @if (row.readAt === null) {
              <button
                type="button"
                class="rounded-control border border-border bg-surface px-3 py-1.5 text-sm font-medium text-muted hover:bg-page hover:text-ink disabled:opacity-50"
                data-testid="notification-mark-read"
                [disabled]="markReadState(row.id).pending"
                (click)="markRead(row.id)"
              >
                {{ 'notifications.markRead' | transloco }}
              </button>
            }
          </li>
        }
      </ul>

      @if (hasMore()) {
        <div class="mt-4">
          <button
            type="button"
            class="rounded-control border border-border bg-surface px-4 py-2 text-sm font-medium text-muted hover:bg-page hover:text-ink disabled:opacity-50"
            data-testid="notifications-load-more"
            [disabled]="loadingMore()"
            (click)="loadMore()"
          >
            @if (loadingMore()) {
              {{ 'content.loading' | transloco }}
            } @else {
              {{ 'search.loadMore' | transloco }}
            }
          </button>
        </div>
      }
    }
  `,
})
export class NotificationsListComponent {
  private readonly api = inject(NotificationsApiService);
  private readonly transloco = inject(TranslocoService);
  private readonly unread = inject(UnreadNotificationsService);

  readonly notifications = signal<Notification[]>([]);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly errorCode = signal<string | null>(null);
  readonly hasMore = signal(false);
  private cursor: string | undefined;

  private readonly markReadStates = signal<Record<string, MarkReadState>>({});

  readonly markReadState = (id: string): MarkReadState =>
    this.markReadStates()[id] ?? IDLE_MARK_READ;

  constructor() {
    void this.loadMore();
  }

  messageKey(notification: Notification): string {
    return resolveNotificationMessage(notification).key;
  }

  messageParams(notification: Notification): Record<string, string> | undefined {
    const { targetType } = resolveNotificationMessage(notification);
    if (!targetType) {
      return undefined;
    }
    return { targetType: this.transloco.translate(`notifications.targetType.${targetType}`) };
  }

  async loadMore(): Promise<void> {
    if (this.loadingMore()) {
      return;
    }
    this.loadingMore.set(true);
    this.errorCode.set(null);
    try {
      const page = await firstValueFrom(this.api.list(this.cursor ? { cursor: this.cursor } : {}));
      this.notifications.update((prev) => [...prev, ...page.data]);
      this.hasMore.set(page.meta.hasMore);
      this.cursor = page.meta.nextCursor;
    } catch (error: unknown) {
      this.errorCode.set(knowhubApiErrorCode(error));
    } finally {
      this.loading.set(false);
      this.loadingMore.set(false);
    }
  }

  async markRead(id: string): Promise<void> {
    if (this.markReadState(id).pending) {
      return;
    }
    this.markReadStates.update((prev) => ({ ...prev, [id]: { pending: true, errorCode: null } }));
    try {
      const updated = await firstValueFrom(this.api.markRead(id));
      this.notifications.update((prev) => prev.map((n) => (n.id === id ? updated : n)));
      this.markReadStates.update((prev) => ({ ...prev, [id]: IDLE_MARK_READ }));
      // The button only shows for `readAt === null` rows, so reaching here always means a
      // genuine unread->read transition — the bell's shared count needs the same correction.
      this.unread.decrement();
    } catch (error: unknown) {
      this.markReadStates.update((prev) => ({
        ...prev,
        [id]: { pending: false, errorCode: knowhubApiErrorCode(error) },
      }));
    }
  }
}
