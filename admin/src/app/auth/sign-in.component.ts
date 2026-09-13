import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

import { AuthShellComponent } from './auth-shell.component';
import { resolveAuthErrorTranslocoKey } from './auth-error-code';
import { AuthSessionService } from './auth-session.service';
import { RETURN_URL_QUERY_PARAM, sanitizeReturnUrl } from './return-url';

/** Shared form-field control classes — plain elements, no Angular Material, matching
 * `BadgeFormComponent`'s (`../badges/badge-form.component.ts`) restyled form controls. */
const LABEL_CLASS = 'text-[var(--kh-text-xs)] font-medium text-[var(--kh-color-text-2)]';
const INPUT_CLASS =
  'h-[var(--kh-control-height)] w-full rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] px-3 text-[var(--kh-text-base)] text-[var(--kh-color-ink)] placeholder:text-[var(--kh-color-text-3)]';
const ERROR_BANNER_CLASS =
  'rounded-[var(--kh-radius-control)] border border-[var(--kh-status-rejected-border)] bg-[var(--kh-status-rejected-bg)] px-3 py-2 text-[var(--kh-text-sm)] text-[var(--kh-status-rejected-text)]';
const BTN_PRIMARY_FULL =
  'flex h-[var(--kh-control-height)] w-full items-center justify-center rounded-[var(--kh-radius-control)] bg-[var(--kh-color-accent)] px-4 text-[var(--kh-text-base)] font-medium text-white hover:bg-[var(--kh-color-accent-hover)] disabled:cursor-not-allowed disabled:opacity-60';

@Component({
  selector: 'app-sign-in',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, TranslocoPipe, AuthShellComponent],
  template: `
    <app-auth-shell>
      <h1
        class="mb-5 text-center text-[var(--kh-text-lg)] font-semibold text-[var(--kh-color-ink)]"
      >
        {{ 'auth.signIn.title' | transloco }}
      </h1>

      <form class="flex flex-col gap-4" [formGroup]="form" (ngSubmit)="submit()">
        <div class="flex flex-col gap-1">
          <label for="sign-in-email" [class]="LABEL_CLASS">{{
            'auth.signIn.email' | transloco
          }}</label>
          <input
            id="sign-in-email"
            type="email"
            autocomplete="email"
            formControlName="email"
            [class]="INPUT_CLASS"
          />
        </div>

        <div class="flex flex-col gap-1">
          <label for="sign-in-password" [class]="LABEL_CLASS">{{
            'auth.signIn.password' | transloco
          }}</label>
          <input
            id="sign-in-password"
            type="password"
            autocomplete="current-password"
            formControlName="password"
            [class]="INPUT_CLASS"
          />
        </div>

        <div class="-mt-2 flex justify-end">
          <a
            routerLink="/auth/forgot-password"
            class="text-[var(--kh-text-sm)] font-medium text-[var(--kh-color-accent)] hover:text-[var(--kh-color-accent-hover)]"
          >
            {{ 'auth.signIn.forgotPassword' | transloco }}
          </a>
        </div>

        @if (errorKey()) {
          <p [class]="ERROR_BANNER_CLASS" role="alert">{{ errorKey() | transloco }}</p>
        }

        <button type="submit" [class]="BTN_PRIMARY_FULL" [disabled]="form.invalid || submitting()">
          {{ 'auth.signIn.submit' | transloco }}
        </button>
      </form>

      <p class="mt-5 text-center text-[var(--kh-text-sm)] text-[var(--kh-color-text-2)]">
        {{ 'auth.signIn.noAccount' | transloco }}
        <a
          routerLink="/auth/sign-up"
          class="font-medium text-[var(--kh-color-accent)] hover:text-[var(--kh-color-accent-hover)]"
        >
          {{ 'auth.signIn.signUpLink' | transloco }}
        </a>
      </p>
    </app-auth-shell>
  `,
})
export class SignInComponent {
  protected readonly LABEL_CLASS = LABEL_CLASS;
  protected readonly INPUT_CLASS = INPUT_CLASS;
  protected readonly ERROR_BANNER_CLASS = ERROR_BANNER_CLASS;
  protected readonly BTN_PRIMARY_FULL = BTN_PRIMARY_FULL;

  private readonly auth = inject(AuthSessionService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly submitting = signal(false);
  readonly errorKey = signal<string | null>(null);

  readonly form = new FormGroup({
    email: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.email],
    }),
    password: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
  });

  async submit(): Promise<void> {
    if (this.form.invalid || this.submitting()) {
      return;
    }

    this.submitting.set(true);
    this.errorKey.set(null);
    const { email, password } = this.form.getRawValue();

    try {
      await this.auth.signInEmail({ email, password });
      const returnUrl = sanitizeReturnUrl(
        this.route.snapshot.queryParamMap.get(RETURN_URL_QUERY_PARAM),
      );
      await this.router.navigateByUrl(returnUrl);
    } catch (error) {
      this.errorKey.set(resolveAuthErrorTranslocoKey(error));
    } finally {
      this.submitting.set(false);
    }
  }
}
