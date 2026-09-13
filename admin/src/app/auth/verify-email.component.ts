import { isPlatformBrowser } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  inject,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

import { AuthShellComponent } from './auth-shell.component';
import { resolveAuthErrorTranslocoKey } from './auth-error-code';
import { AuthSessionService } from './auth-session.service';
import { interpretVerifyEmailQuery } from './verify-email-query';

const SUCCESS_BANNER_CLASS =
  'rounded-[var(--kh-radius-control)] border border-[var(--kh-status-published-border)] bg-[var(--kh-status-published-bg)] px-3 py-2 text-[var(--kh-text-sm)] text-[var(--kh-status-published-text)]';
const ERROR_BANNER_CLASS =
  'rounded-[var(--kh-radius-control)] border border-[var(--kh-status-rejected-border)] bg-[var(--kh-status-rejected-bg)] px-3 py-2 text-[var(--kh-text-sm)] text-[var(--kh-status-rejected-text)]';

@Component({
  selector: 'app-verify-email',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, AuthShellComponent],
  template: `
    <app-auth-shell>
      <h1
        class="mb-5 text-center text-[var(--kh-text-lg)] font-semibold text-[var(--kh-color-ink)]"
      >
        {{ 'auth.verifyEmail.title' | transloco }}
      </h1>

      @if (pending()) {
        <p class="text-center text-[var(--kh-text-sm)] text-[var(--kh-color-text-2)]">
          {{ 'auth.verifyEmail.pending' | transloco }}
        </p>
      } @else if (success()) {
        <p [class]="SUCCESS_BANNER_CLASS" role="status">
          {{ 'auth.verifyEmail.success' | transloco }}
        </p>
        <p class="mt-4 text-center text-[var(--kh-text-sm)]">
          <a
            routerLink="/auth/sign-in"
            class="font-medium text-[var(--kh-color-accent)] hover:text-[var(--kh-color-accent-hover)]"
          >
            {{ 'auth.signIn.title' | transloco }}
          </a>
        </p>
      } @else {
        <p [class]="ERROR_BANNER_CLASS" role="alert">
          {{ errorKey() ?? 'auth.verifyEmail.missingToken' | transloco }}
        </p>
      }
    </app-auth-shell>
  `,
})
export class VerifyEmailComponent {
  protected readonly SUCCESS_BANNER_CLASS = SUCCESS_BANNER_CLASS;
  protected readonly ERROR_BANNER_CLASS = ERROR_BANNER_CLASS;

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
