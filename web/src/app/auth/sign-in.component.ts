import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

import { resolveAuthErrorTranslocoKey } from './auth-error-code';
import { AuthSessionService } from './auth-session.service';
import { RETURN_URL_QUERY_PARAM, sanitizeReturnUrl } from './return-url';

@Component({
  selector: 'app-sign-in',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, TranslocoPipe],
  template: `
    <div class="mx-auto max-w-md space-y-6">
      <h1 class="text-2xl font-semibold">{{ 'auth.signIn.title' | transloco }}</h1>

      <form class="space-y-4" [formGroup]="form" (ngSubmit)="submit()">
        <label class="block space-y-1">
          <span class="text-sm font-medium">{{ 'auth.signIn.email' | transloco }}</span>
          <input
            type="email"
            autocomplete="email"
            class="w-full rounded-lg border border-slate-300 px-3 py-2"
            formControlName="email"
          />
        </label>

        <label class="block space-y-1">
          <span class="text-sm font-medium">{{ 'auth.signIn.password' | transloco }}</span>
          <input
            type="password"
            autocomplete="current-password"
            class="w-full rounded-lg border border-slate-300 px-3 py-2"
            formControlName="password"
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
          {{ 'auth.signIn.submit' | transloco }}
        </button>
      </form>

      <p class="text-sm text-slate-600">
        <a routerLink="/auth/forgot-password" class="underline">{{
          'auth.signIn.forgotPassword' | transloco
        }}</a>
      </p>

      <p class="text-sm text-slate-600">
        {{ 'auth.signIn.noAccount' | transloco }}
        <a routerLink="/auth/sign-up" class="font-medium underline">{{
          'auth.signIn.signUpLink' | transloco
        }}</a>
      </p>
    </div>
  `,
})
export class SignInComponent {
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
