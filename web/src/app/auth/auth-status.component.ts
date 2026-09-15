import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

import { AuthSessionService } from './auth-session.service';
import { TeacherStatusService } from './teacher-status.service';

@Component({
  selector: 'app-auth-status',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe],
  template: `
    <div class="flex items-center gap-2 text-sm md:gap-3">
      @if (session()?.user; as user) {
        <a
          routerLink="/profile"
          class="flex h-8 w-8 items-center justify-center rounded-full bg-accent-subtle text-xs font-semibold text-accent"
          [title]="'auth.status.signedInAs' | transloco: { email: user.email }"
        >
          <span class="sr-only">{{ 'nav.profile' | transloco }}</span>
          {{ initials(user) }}
        </a>
        @if (teacherVerified()) {
          <a routerLink="/author/content" class="hidden text-muted hover:text-ink lg:inline">{{
            'auth.status.authorLink' | transloco
          }}</a>
          <a routerLink="/author/library" class="hidden text-muted hover:text-ink lg:inline">{{
            'auth.status.libraryLink' | transloco
          }}</a>
          <a routerLink="/author/paths" class="hidden text-muted hover:text-ink lg:inline">{{
            'auth.status.pathsLink' | transloco
          }}</a>
        }
        <button
          type="button"
          class="rounded-control border border-border px-2 py-1.5 text-muted hover:bg-page hover:text-ink md:px-3"
          [disabled]="signingOut()"
          (click)="signOut()"
        >
          {{ 'auth.signOut' | transloco }}
        </button>
      } @else {
        <div class="flex items-center gap-1 text-xs md:gap-3 md:text-sm">
          <a
            routerLink="/auth/sign-in"
            class="whitespace-nowrap py-1.5 text-muted hover:text-ink md:py-0"
          >
            {{ 'auth.status.signIn' | transloco }}
          </a>
          <a
            routerLink="/auth/sign-up"
            class="flex h-9 items-center whitespace-nowrap rounded-control bg-accent px-1.5 font-medium text-white hover:bg-accent-hover md:px-3.5"
          >
            {{ 'auth.status.signUp' | transloco }}
          </a>
        </div>
      }
    </div>
  `,
})
/**
 * Header session widget. The Author nav links (`/author/content`, `/author/library`,
 * `/author/paths`) are gated on `TeacherStatusService#verified`, not merely on being
 * signed in (P7-T24 fix) — a plain student session used to see all three and hit
 * `TEACHER_NOT_VERIFIED` on click. `verified()` reads `false` while the teacher-status
 * check is still in flight, the same as once it resolves "not verified" — the links stay
 * hidden rather than flashing on then off (`TeacherStatusService` doc comment).
 */
export class AuthStatusComponent {
  private readonly auth = inject(AuthSessionService);
  private readonly teacherStatus = inject(TeacherStatusService);

  readonly session = this.auth.session;
  readonly teacherVerified = this.teacherStatus.verified;
  readonly signingOut = signal(false);

  /** Avatar chip text — up to 2 characters from the display name, falling back to the
   * email's local part when the name is blank. Pure presentation, no new session state. */
  initials(user: { name: string; email: string }): string {
    const nameParts = user.name.trim().split(/\s+/).filter(Boolean);
    if (nameParts.length > 0) {
      return nameParts
        .slice(0, 2)
        .map((part) => part[0])
        .join('')
        .toUpperCase();
    }
    const localPart = user.email.split('@')[0] ?? user.email;
    return localPart.slice(0, 2).toUpperCase();
  }

  async signOut(): Promise<void> {
    if (this.signingOut()) {
      return;
    }
    this.signingOut.set(true);
    try {
      await this.auth.signOut();
    } finally {
      this.signingOut.set(false);
    }
  }
}
