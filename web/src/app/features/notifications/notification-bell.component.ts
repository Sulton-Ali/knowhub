import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  PLATFORM_ID,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

import { AuthSessionService } from '../../auth/auth-session.service';
import { NotificationsApiService } from '../../api/notifications-api.service';

/** The count fetch is capped here — past this, the badge just reads "9+" (see `unreadDisplay`). */
const UNREAD_FETCH_LIMIT = 10;

/**
 * Bell entry point into `/notifications` (docs/05-API.md § Moderation (admin panel)).
 * There is no unread-count endpoint (`packages/contracts/src/notifications.ts`), so the
 * badge is derived: `GET /me/notifications?unreadOnly=true&limit=10` and the returned row
 * count, capped at "9+" past the fetch limit — an honest lower bound, never a fabricated
 * exact count beyond what was actually fetched.
 *
 * Session-gated like `AuthStatusComponent`: renders nothing signed out, and only fetches
 * in the browser (`isPlatformBrowser`) — `AuthSessionService#session` stays `null` during
 * SSR by construction, so this is a defensive second guard, not the only one.
 */
@Component({
  selector: 'app-notification-bell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe],
  template: `
    @if (session()) {
      <a
        routerLink="/notifications"
        class="relative text-sm font-medium text-slate-700 hover:text-slate-900"
        data-testid="notification-bell"
      >
        {{ 'notifications.bellLabel' | transloco }}
        @if (unreadDisplay(); as count) {
          <span
            class="ml-1 inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-red-600 px-1.5 py-0.5 text-xs font-semibold text-white"
            data-testid="notification-bell-count"
          >
            {{ count }}
          </span>
        }
      </a>
    }
  `,
})
export class NotificationBellComponent {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly auth = inject(AuthSessionService);
  private readonly api = inject(NotificationsApiService);

  readonly session = this.auth.session;
  readonly unreadCount = signal<number | null>(null);

  readonly unreadDisplay = computed(() => {
    const count = this.unreadCount();
    if (!count) {
      return null;
    }
    return count > 9 ? '9+' : String(count);
  });

  constructor() {
    effect(() => {
      const signedIn = this.session() !== null;
      if (!isPlatformBrowser(this.platformId) || !signedIn) {
        return;
      }
      untracked(() => this.fetchUnreadCount());
    });
  }

  private fetchUnreadCount(): void {
    this.api.list({ unreadOnly: true, limit: UNREAD_FETCH_LIMIT }).subscribe({
      next: (page) => this.unreadCount.set(page.data.length),
      error: () => this.unreadCount.set(null),
    });
  }
}
