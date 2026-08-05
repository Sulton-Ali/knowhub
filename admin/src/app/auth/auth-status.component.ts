import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

import { AuthSessionService } from './auth-session.service';

@Component({
  selector: 'app-auth-status',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, MatButtonModule],
  template: `
    <div class="flex items-center gap-3 text-sm">
      @if (session()?.user; as user) {
        <span>{{ 'auth.status.signedInAs' | transloco: { email: user.email } }}</span>
        <button mat-stroked-button type="button" [disabled]="signingOut()" (click)="signOut()">
          {{ 'auth.signOut' | transloco }}
        </button>
      } @else {
        <a routerLink="/auth/sign-in">{{ 'auth.status.signIn' | transloco }}</a>
        <a routerLink="/auth/sign-up">{{ 'auth.status.signUp' | transloco }}</a>
      }
    </div>
  `,
})
export class AuthStatusComponent {
  private readonly auth = inject(AuthSessionService);

  readonly session = this.auth.session;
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
