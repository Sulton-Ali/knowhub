import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import type { UserRole } from '@knowhub/contracts';

import { RolesApiService } from './roles-api.service';
import { AuthSessionService } from './auth-session.service';

/**
 * Shared "which roles does the signed-in caller hold" lookup — one `providedIn: 'root'`
 * instance (house pattern per `AuthSessionService`/`TeacherStatusService` in `web`),
 * fetched once per sign-in via `GET /me/roles` and read by `AdminShellComponent` to
 * decide which nav sections to render.
 *
 * This is UX only, not access control: every admin route is already gated server-side
 * (`@Auth('moderator')` / `@Auth('super_admin')` per `docs/05-API.md`), and
 * `moderatorSessionGuard` only checks for a hydrated session, never a role — same posture
 * this service keeps. Hiding "Users & roles" for a non-super_admin caller just avoids
 * showing a link that would 403; it is not the thing that stops them reaching the page.
 *
 * `roles()` is `null` while unknown: loading, signed out, or a load failure. Every
 * consumer that needs a yes/no answer uses `isSuperAdmin()`, which reads `null` (and any
 * roles list without `super_admin`) as "no" — the fetch failing renders the moderator
 * baseline, never the elevated one.
 */
@Injectable({ providedIn: 'root' })
export class RolesService {
  private readonly api = inject(RolesApiService);
  private readonly auth = inject(AuthSessionService);

  /** `null` while loading, signed out, or on a load failure. */
  readonly roles = signal<UserRole[] | null>(null);

  readonly isSuperAdmin = computed(() => this.roles()?.includes('super_admin') ?? false);

  constructor() {
    effect(() => {
      const signedIn = this.auth.session() !== null;
      if (!signedIn) {
        untracked(() => this.roles.set(null));
        return;
      }
      untracked(() => this.refresh());
    });
  }

  private refresh(): void {
    this.api.getMine().subscribe({
      next: (response) => this.roles.set(response.roles),
      // Fetch failure: fall back to the moderator baseline (no roles known, so
      // `isSuperAdmin()` reads false) rather than leaving the previous value in place.
      error: () => this.roles.set(null),
    });
  }
}
