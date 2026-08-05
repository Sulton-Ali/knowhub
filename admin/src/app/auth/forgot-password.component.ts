import { isPlatformBrowser } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, PLATFORM_ID, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

import { resolveAuthErrorTranslocoKey } from './auth-error-code';
import { AuthSessionService } from './auth-session.service';

@Component({
  selector: 'app-forgot-password',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    RouterLink,
    TranslocoPipe,
    MatCardModule,
    MatFormFieldModule,
    MatInputModule,
    MatButtonModule,
  ],
  template: `
    <mat-card class="mx-auto max-w-md">
      <mat-card-header>
        <mat-card-title>{{ 'auth.forgotPassword.title' | transloco }}</mat-card-title>
      </mat-card-header>
      <mat-card-content class="flex flex-col gap-4 pt-4">
        @if (completed()) {
          <p>{{ 'auth.forgotPassword.success' | transloco }}</p>
          <a routerLink="/auth/sign-in">{{ 'auth.signIn.title' | transloco }}</a>
        } @else {
          <form class="flex flex-col gap-4" [formGroup]="form" (ngSubmit)="submit()">
            <mat-form-field appearance="outline">
              <mat-label>{{ 'auth.forgotPassword.email' | transloco }}</mat-label>
              <input matInput type="email" autocomplete="email" formControlName="email" />
            </mat-form-field>

            @if (errorKey()) {
              <p class="text-sm text-red-700" role="alert">{{ errorKey() | transloco }}</p>
            }

            <button
              mat-flat-button
              color="primary"
              type="submit"
              [disabled]="form.invalid || submitting()"
            >
              {{ 'auth.forgotPassword.submit' | transloco }}
            </button>
          </form>
        }
      </mat-card-content>
    </mat-card>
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
