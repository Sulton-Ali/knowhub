import { isPlatformBrowser } from '@angular/common';
import {
  computed,
  effect,
  inject,
  Injectable,
  PLATFORM_ID,
  signal,
  untracked,
} from '@angular/core';
import type { TeacherApplicationStatus } from '@knowhub/contracts';

import { TeacherApplicationApiService } from '../api/teacher-application-api.service';
import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import { AuthSessionService } from './auth-session.service';

/** `'none'` — the caller has never applied — is not a `TeacherApplicationStatus` value;
 * `GET /me/teacher-application` answers that case with `404 NOT_FOUND` instead of a body
 * (`packages/contracts/src/teacher-applications.ts`), so this widens the status type by
 * one case rather than reusing the DB enum as-is. */
export type TeacherStatus = 'none' | TeacherApplicationStatus;

/**
 * Shared "is this caller a verified teacher" lookup — one `providedIn: 'root'` instance
 * (house pattern per `AuthSessionService`/`UnreadNotificationsService`), read by both
 * `AuthStatusComponent` (header Author-nav gating, P7-T24) and `ProfileComponent` (the
 * "become a teacher" entry point, P7-T20), so there is exactly one place that answers the
 * question instead of two components each deriving it independently.
 *
 * Fetches `GET /me/teacher-application` once per sign-in, mirroring
 * `NotificationBellComponent`'s effect-on-`session()` pattern: browser-only
 * (`isPlatformBrowser`), and skipped entirely while signed out. The effect re-fires
 * whenever `AuthSessionService#session` changes identity, which happens on every
 * `refreshSession()` call, not only a genuine sign-in/out transition — an accepted
 * over-fetch, the same tradeoff `NotificationBellComponent` already makes.
 *
 * `status` is `null` while unknown: loading, signed out, or a load failure. Every
 * consumer treats `null` as "not verified" — `ProfileComponent`'s own
 * `becomeTeacherState` already did this before the extraction, and `AuthStatusComponent`
 * gating the Author links on `verified()` gets the same "hide, don't flash" behaviour for
 * free while the first fetch is still in flight.
 *
 * A mid-session approval (an application moving from `pending` to `verified` while the
 * tab stays open) is not pushed here — there is no server-push channel yet — so a header
 * that just got approved keeps showing the old nav until the next page reload. Acceptable
 * for MVP (task ruling, P7-T24).
 */
@Injectable({ providedIn: 'root' })
export class TeacherStatusService {
  private readonly api = inject(TeacherApplicationApiService);
  private readonly auth = inject(AuthSessionService);
  private readonly platformId = inject(PLATFORM_ID);

  /** `null` while loading, signed out, or on a load failure. */
  readonly status = signal<TeacherStatus | null>(null);

  /** `true` only once `status` is confirmed `'verified'` — everything else, including
   * `null` (still loading), reads as not verified. */
  readonly verified = computed(() => this.status() === 'verified');

  constructor() {
    effect(() => {
      const signedIn = this.auth.session() !== null;
      if (!isPlatformBrowser(this.platformId) || !signedIn) {
        untracked(() => this.status.set(null));
        return;
      }
      untracked(() => this.refresh());
    });
  }

  private refresh(): void {
    this.api.getMine().subscribe({
      next: (application) => this.status.set(application.status),
      error: (error: unknown) => {
        this.status.set(knowhubApiErrorCode(error) === 'NOT_FOUND' ? 'none' : null);
      },
    });
  }
}
