import { isPlatformBrowser } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, PLATFORM_ID, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

import { resolveAuthErrorTranslocoKey } from './auth-error-code';
import { AuthSessionService } from './auth-session.service';

@Component({
  selector: 'app-reset-password',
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
        <mat-card-title>{{ 'auth.resetPassword.title' | transloco }}</mat-card-title>
      </mat-card-header>
      <mat-card-content class="flex flex-col gap-4 pt-4">
        @if (completed()) {
          <p class="text-green-800">{{ 'auth.resetPassword.success' | transloco }}</p>
          <a routerLink="/auth/sign-in">{{ 'auth.signIn.title' | transloco }}</a>
        } @else if (!token()) {
          <p class="text-red-700" role="alert">
            {{ 'auth.resetPassword.missingToken' | transloco }}
          </p>
        } @else {
          <form class="flex flex-col gap-4" [formGroup]="form" (ngSubmit)="submit()">
            <mat-form-field appearance="outline">
              <mat-label>{{ 'auth.resetPassword.newPassword' | transloco }}</mat-label>
              <input
                matInput
                type="password"
                autocomplete="new-password"
                formControlName="newPassword"
              />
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
              {{ 'auth.resetPassword.submit' | transloco }}
            </button>
          </form>
        }
      </mat-card-content>
    </mat-card>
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
