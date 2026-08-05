import { isPlatformBrowser } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, PLATFORM_ID, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

import { resolveAuthErrorTranslocoKey } from './auth-error-code';
import { AuthSessionService } from './auth-session.service';

@Component({
  selector: 'app-sign-up',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, TranslocoPipe],
  template: `
    <div class="mx-auto max-w-md space-y-6">
      <h1 class="text-2xl font-semibold">{{ 'auth.signUp.title' | transloco }}</h1>

      @if (completed()) {
        <p class="text-sm text-green-800">{{ 'auth.signUp.success' | transloco }}</p>
        <a routerLink="/auth/sign-in" class="text-sm font-medium underline">{{
          'auth.signIn.title' | transloco
        }}</a>
      } @else {
        <form class="space-y-4" [formGroup]="form" (ngSubmit)="submit()">
          <label class="block space-y-1">
            <span class="text-sm font-medium">{{ 'auth.signUp.firstName' | transloco }}</span>
            <input
              type="text"
              autocomplete="given-name"
              class="w-full rounded-lg border border-slate-300 px-3 py-2"
              formControlName="firstName"
            />
          </label>

          <label class="block space-y-1">
            <span class="text-sm font-medium">{{ 'auth.signUp.lastName' | transloco }}</span>
            <input
              type="text"
              autocomplete="family-name"
              class="w-full rounded-lg border border-slate-300 px-3 py-2"
              formControlName="lastName"
            />
          </label>

          <label class="block space-y-1">
            <span class="text-sm font-medium">{{ 'auth.signUp.dateOfBirth' | transloco }}</span>
            <input
              type="date"
              class="w-full rounded-lg border border-slate-300 px-3 py-2"
              formControlName="dateOfBirth"
            />
          </label>

          <label class="block space-y-1">
            <span class="text-sm font-medium">{{ 'auth.signUp.email' | transloco }}</span>
            <input
              type="email"
              autocomplete="email"
              class="w-full rounded-lg border border-slate-300 px-3 py-2"
              formControlName="email"
            />
          </label>

          <label class="block space-y-1">
            <span class="text-sm font-medium">{{ 'auth.signUp.password' | transloco }}</span>
            <input
              type="password"
              autocomplete="new-password"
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
            {{ 'auth.signUp.submit' | transloco }}
          </button>
        </form>

        <p class="text-sm text-slate-600">
          {{ 'auth.signUp.hasAccount' | transloco }}
          <a routerLink="/auth/sign-in" class="font-medium underline">{{
            'auth.signUp.signInLink' | transloco
          }}</a>
        </p>
      }
    </div>
  `,
})
export class SignUpComponent {
  private readonly auth = inject(AuthSessionService);
  private readonly platformId = inject(PLATFORM_ID);

  readonly submitting = signal(false);
  readonly completed = signal(false);
  readonly errorKey = signal<string | null>(null);

  readonly form = new FormGroup({
    firstName: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    lastName: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    dateOfBirth: new FormControl('', { nonNullable: true }),
    email: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.email],
    }),
    password: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(8)],
    }),
  });

  async submit(): Promise<void> {
    if (this.form.invalid || this.submitting() || !isPlatformBrowser(this.platformId)) {
      return;
    }

    this.submitting.set(true);
    this.errorKey.set(null);
    const raw = this.form.getRawValue();
    const callbackURL = `${globalThis.location.origin}/auth/verify-email`;

    try {
      await this.auth.signUpEmail({
        email: raw.email,
        password: raw.password,
        firstName: raw.firstName,
        lastName: raw.lastName,
        ...(raw.dateOfBirth ? { dateOfBirth: raw.dateOfBirth } : {}),
        callbackURL,
      });
      this.completed.set(true);
    } catch (error) {
      this.errorKey.set(resolveAuthErrorTranslocoKey(error));
    } finally {
      this.submitting.set(false);
    }
  }
}
