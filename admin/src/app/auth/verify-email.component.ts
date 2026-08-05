import { isPlatformBrowser } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  inject,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import { MatCardModule } from '@angular/material/card';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

import { resolveAuthErrorTranslocoKey } from './auth-error-code';
import { AuthSessionService } from './auth-session.service';
import { interpretVerifyEmailQuery } from './verify-email-query';

@Component({
  selector: 'app-verify-email',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, MatCardModule],
  template: `
    <mat-card class="mx-auto max-w-md">
      <mat-card-header>
        <mat-card-title>{{ 'auth.verifyEmail.title' | transloco }}</mat-card-title>
      </mat-card-header>
      <mat-card-content class="pt-4">
        @if (pending()) {
          <p>{{ 'auth.verifyEmail.pending' | transloco }}</p>
        } @else if (success()) {
          <p class="text-green-800">{{ 'auth.verifyEmail.success' | transloco }}</p>
          <a routerLink="/auth/sign-in">{{ 'auth.signIn.title' | transloco }}</a>
        } @else {
          <p class="text-red-700" role="alert">
            {{ (errorKey() ?? 'auth.verifyEmail.missingToken') | transloco }}
          </p>
        }
      </mat-card-content>
    </mat-card>
  `,
})
export class VerifyEmailComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly auth = inject(AuthSessionService);
  private readonly platformId = inject(PLATFORM_ID);

  readonly pending = signal(true);
  readonly success = signal(false);
  readonly errorKey = signal<string | null>(null);

  constructor() {
    afterNextRender(() => {
      void this.runVerification();
    });
  }

  private async runVerification(): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) {
      this.pending.set(false);
      return;
    }

    const query = this.route.snapshot.queryParamMap;
    const outcome = interpretVerifyEmailQuery({
      token: query.get('token'),
      error: query.get('error'),
    });

    if (outcome.kind === 'redirect-error') {
      this.errorKey.set(resolveAuthErrorTranslocoKey({ code: outcome.errorCode }));
      this.pending.set(false);
      return;
    }

    if (outcome.kind === 'redirect-success') {
      this.success.set(true);
      await this.auth.refreshSession();
      this.pending.set(false);
      return;
    }

    try {
      await this.auth.verifyEmail(outcome.token);
      this.success.set(true);
    } catch (error) {
      this.errorKey.set(resolveAuthErrorTranslocoKey(error));
    } finally {
      this.pending.set(false);
    }
  }
}
