import { isPlatformBrowser } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, PLATFORM_ID, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

import { resolveAuthErrorTranslocoKey } from './auth-error-code';
import { AuthSessionService } from './auth-session.service';

@Component({
  selector: 'app-reset-password',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, TranslocoPipe],
  template: `
    <div class="mx-auto max-w-md space-y-6">
      <h1 class="text-2xl font-semibold">{{ 'auth.resetPassword.title' | transloco }}</h1>

      @if (completed()) {
        <p class="text-sm text-green-800">{{ 'auth.resetPassword.success' | transloco }}</p>
        <a routerLink="/auth/sign-in" class="text-sm font-medium underline">{{
          'auth.signIn.title' | transloco
        }}</a>
      } @else if (!token()) {
        <p class="text-sm text-red-700" role="alert">
          {{ 'auth.resetPassword.missingToken' | transloco }}
        </p>
      } @else {
        <form class="space-y-4" [formGroup]="form" (ngSubmit)="submit()">
          <label class="block space-y-1">
            <span class="text-sm font-medium">{{
              'auth.resetPassword.newPassword' | transloco
            }}</span>
            <input
              type="password"
              autocomplete="new-password"
              class="w-full rounded-lg border border-slate-300 px-3 py-2"
              formControlName="newPassword"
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
            {{ 'auth.resetPassword.submit' | transloco }}
          </button>
        </form>
      }
    </div>
  `,
})
export class ResetPasswordComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly auth = inject(AuthSessionService);
  private readonly platformId = inject(PLATFORM_ID);

  readonly token = signal<string | null>(null);
  readonly submitting = signal(false);
  readonly completed = signal(false);
  readonly errorKey = signal<string | null>(null);

  readonly form = new FormGroup({
    newPassword: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(8)],
    }),
  });

  constructor() {
    if (isPlatformBrowser(this.platformId)) {
      this.token.set(this.route.snapshot.queryParamMap.get('token'));
    }
  }

  async submit(): Promise<void> {
    const token = this.token();
    if (!token || this.form.invalid || this.submitting()) {
      return;
    }

    this.submitting.set(true);
    this.errorKey.set(null);

    try {
      await this.auth.resetPassword({ token, newPassword: this.form.controls.newPassword.value });
      this.completed.set(true);
    } catch (error) {
      this.errorKey.set(resolveAuthErrorTranslocoKey(error));
    } finally {
      this.submitting.set(false);
    }
  }
}
