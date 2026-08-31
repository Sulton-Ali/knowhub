import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  PLATFORM_ID,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

import { AuthSessionService } from '../../auth/auth-session.service';
import { UnreadNotificationsService } from './unread-notifications.service';

/**
 * Bell entry point into `/notifications` (docs/05-API.md § Moderation (admin panel)).
 * The unread count itself lives in `UnreadNotificationsService` — a shared instance so a
 * mark-read on `/notifications` updates this badge immediately, not just on reload — and
 * is displayed capped at "9+" past its fetch limit: an honest lower bound, never a
 * fabricated exact count beyond what was actually fetched.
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
        class="relative inline-flex h-9 w-9 items-center justify-center rounded-control text-muted hover:bg-page hover:text-ink"
        [attr.aria-label]="'notifications.bellLabel' | transloco"
        data-testid="notification-bell"
      >
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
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
        @if (unreadDisplay(); as count) {
          <span
            class="absolute top-1 right-1 inline-flex min-w-[1.1rem] items-center justify-center rounded-full bg-red-600 px-1 py-px text-[10px] font-semibold text-white"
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
  private readonly unread = inject(UnreadNotificationsService);

  readonly session = this.auth.session;

  readonly unreadDisplay = computed(() => {
    const count = this.unread.count();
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
      untracked(() => this.unread.refresh());
    });
  }
}
