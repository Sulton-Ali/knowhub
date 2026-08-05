import { isPlatformBrowser } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, PLATFORM_ID, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

import { resolveAuthErrorTranslocoKey } from './auth-error-code';
import { AuthSessionService } from './auth-session.service';

@Component({
  selector: 'app-forgot-password',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, TranslocoPipe],
  template: `
    <div class="mx-auto max-w-md space-y-6">
      <h1 class="text-2xl font-semibold">{{ 'auth.forgotPassword.title' | transloco }}</h1>

      @if (completed()) {
        <p class="text-sm text-slate-700">{{ 'auth.forgotPassword.success' | transloco }}</p>
        <a routerLink="/auth/sign-in" class="text-sm font-medium underline">{{
          'auth.signIn.title' | transloco
        }}</a>
      } @else {
        <form class="space-y-4" [formGroup]="form" (ngSubmit)="submit()">
          <label class="block space-y-1">
            <span class="text-sm font-medium">{{ 'auth.forgotPassword.email' | transloco }}</span>
            <input
              type="email"
              autocomplete="email"
              class="w-full rounded-lg border border-slate-300 px-3 py-2"
              formControlName="email"
            />
          </label>

          @if (errorKey()) {
            <p class="text-sm text-red-700" role="alert">{{ errorKey() | transloco }}</p>
          }

          <button
            type="submit"
            class="w-full rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
            [disabled]="form.invalid || submitting()"
          >
            {{ 'auth.forgotPassword.submit' | transloco }}
          </button>
        </form>
      }
    </div>
  `,
})
export class ForgotPasswordComponent {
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
