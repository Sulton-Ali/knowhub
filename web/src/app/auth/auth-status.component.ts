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
    <div class="flex items-center gap-3 text-sm">
      @if (session()?.user; as user) {
        <span>{{ 'auth.status.signedInAs' | transloco: { email: user.email } }}</span>
        <a routerLink="/profile" class="underline">{{ 'nav.profile' | transloco }}</a>
        @if (teacherVerified()) {
          <a routerLink="/author/content" class="underline">{{
            'auth.status.authorLink' | transloco
          }}</a>
          <a routerLink="/author/library" class="underline">{{
            'auth.status.libraryLink' | transloco
          }}</a>
          <a routerLink="/author/paths" class="underline">{{
            'auth.status.pathsLink' | transloco
          }}</a>
        }
        <button
          type="button"
          class="rounded-lg border border-slate-300 px-3 py-1.5 hover:bg-slate-50"
          [disabled]="signingOut()"
          (click)="signOut()"
        >
          {{ 'auth.signOut' | transloco }}
        </button>
      } @else {
        <a routerLink="/auth/sign-in" class="underline">{{ 'auth.status.signIn' | transloco }}</a>
        <a routerLink="/auth/sign-up" class="font-medium underline">{{
          'auth.status.signUp' | transloco
        }}</a>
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
