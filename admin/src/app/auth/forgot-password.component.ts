import { isPlatformBrowser } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, PLATFORM_ID, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

import { AuthShellComponent } from './auth-shell.component';
import { resolveAuthErrorTranslocoKey } from './auth-error-code';
import { AuthSessionService } from './auth-session.service';

/** Same shared form-field control classes as `SignInComponent`
 * (`./sign-in.component.ts`) — duplicated here rather than exported, matching this
 * codebase's existing per-form-component duplication of these constants
 * (`TagFormDialogComponent`, `../taxonomy/tag-form-dialog.component.ts`). */
const LABEL_CLASS = 'text-[var(--kh-text-xs)] font-medium text-[var(--kh-color-text-2)]';
const INPUT_CLASS =
  'h-[var(--kh-control-height)] w-full rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] px-3 text-[var(--kh-text-base)] text-[var(--kh-color-ink)] placeholder:text-[var(--kh-color-text-3)]';
const ERROR_BANNER_CLASS =
  'rounded-[var(--kh-radius-control)] border border-[var(--kh-status-rejected-border)] bg-[var(--kh-status-rejected-bg)] px-3 py-2 text-[var(--kh-text-sm)] text-[var(--kh-status-rejected-text)]';
const SUCCESS_BANNER_CLASS =
  'rounded-[var(--kh-radius-control)] border border-[var(--kh-status-published-border)] bg-[var(--kh-status-published-bg)] px-3 py-2 text-[var(--kh-text-sm)] text-[var(--kh-status-published-text)]';
const BTN_PRIMARY_FULL =
  'flex h-[var(--kh-control-height)] w-full items-center justify-center rounded-[var(--kh-radius-control)] bg-[var(--kh-color-accent)] px-4 text-[var(--kh-text-base)] font-medium text-white hover:bg-[var(--kh-color-accent-hover)] disabled:cursor-not-allowed disabled:opacity-60';

@Component({
  selector: 'app-forgot-password',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, TranslocoPipe, AuthShellComponent],
  template: `
    <app-auth-shell>
      <h1
        class="mb-5 text-center text-[var(--kh-text-lg)] font-semibold text-[var(--kh-color-ink)]"
      >
        {{ 'auth.forgotPassword.title' | transloco }}
      </h1>

      @if (completed()) {
        <p [class]="SUCCESS_BANNER_CLASS" role="status">
          {{ 'auth.forgotPassword.success' | transloco }}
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
        <form class="flex flex-col gap-4" [formGroup]="form" (ngSubmit)="submit()">
          <div class="flex flex-col gap-1">
            <label for="forgot-password-email" [class]="LABEL_CLASS">{{
              'auth.forgotPassword.email' | transloco
            }}</label>
            <input
              id="forgot-password-email"
              type="email"
              autocomplete="email"
              formControlName="email"
              [class]="INPUT_CLASS"
            />
          </div>

          @if (errorKey()) {
            <p [class]="ERROR_BANNER_CLASS" role="alert">{{ errorKey() | transloco }}</p>
          }

          <button
            type="submit"
            [class]="BTN_PRIMARY_FULL"
            [disabled]="form.invalid || submitting()"
          >
            {{ 'auth.forgotPassword.submit' | transloco }}
          </button>
        </form>
      }
    </app-auth-shell>
  `,
})
export class ForgotPasswordComponent {
  protected readonly LABEL_CLASS = LABEL_CLASS;
  protected readonly INPUT_CLASS = INPUT_CLASS;
  protected readonly ERROR_BANNER_CLASS = ERROR_BANNER_CLASS;
  protected readonly SUCCESS_BANNER_CLASS = SUCCESS_BANNER_CLASS;
  protected readonly BTN_PRIMARY_FULL = BTN_PRIMARY_FULL;

  private readonly auth = inject(AuthSessionService);
  private readonly platformId = inject(PLATFORM_ID);

  readonly submitting = signal(false);
  readonly completed = signal(false);
  readonly errorKey = signal<string | null>(null);

  readonly form = new FormGroup({
    email: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.email],
    }),
  });

  async submit(): Promise<void> {
    if (this.form.invalid || this.submitting() || !isPlatformBrowser(this.platformId)) {
      return;
    }

    this.submitting.set(true);
    this.errorKey.set(null);
    const redirectTo = `${globalThis.location.origin}/auth/reset-password`;

    try {
      await this.auth.forgetPassword({ email: this.form.controls.email.value, redirectTo });
      this.completed.set(true);
    } catch (error) {
      this.errorKey.set(resolveAuthErrorTranslocoKey(error));
    } finally {
      this.submitting.set(false);
    }
  }
}
