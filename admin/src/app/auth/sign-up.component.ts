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
  selector: 'app-sign-up',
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
        <mat-card-title>{{ 'auth.signUp.title' | transloco }}</mat-card-title>
      </mat-card-header>
      <mat-card-content class="flex flex-col gap-4 pt-4">
        @if (completed()) {
          <p class="text-sm text-green-800">{{ 'auth.signUp.success' | transloco }}</p>
          <a routerLink="/auth/sign-in">{{ 'auth.signIn.title' | transloco }}</a>
        } @else {
          <form class="flex flex-col gap-4" [formGroup]="form" (ngSubmit)="submit()">
            <mat-form-field appearance="outline">
              <mat-label>{{ 'auth.signUp.firstName' | transloco }}</mat-label>
              <input matInput autocomplete="given-name" formControlName="firstName" />
            </mat-form-field>
            <mat-form-field appearance="outline">
              <mat-label>{{ 'auth.signUp.lastName' | transloco }}</mat-label>
              <input matInput autocomplete="family-name" formControlName="lastName" />
            </mat-form-field>
            <mat-form-field appearance="outline">
              <mat-label>{{ 'auth.signUp.dateOfBirth' | transloco }}</mat-label>
              <input matInput type="date" formControlName="dateOfBirth" />
            </mat-form-field>
            <mat-form-field appearance="outline">
              <mat-label>{{ 'auth.signUp.email' | transloco }}</mat-label>
              <input matInput type="email" autocomplete="email" formControlName="email" />
            </mat-form-field>
            <mat-form-field appearance="outline">
              <mat-label>{{ 'auth.signUp.password' | transloco }}</mat-label>
              <input
                matInput
                type="password"
                autocomplete="new-password"
                formControlName="password"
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
              {{ 'auth.signUp.submit' | transloco }}
            </button>
          </form>
          <p class="text-sm">
            {{ 'auth.signUp.hasAccount' | transloco }}
            <a routerLink="/auth/sign-in">{{ 'auth.signUp.signInLink' | transloco }}</a>
          </p>
        }
      </mat-card-content>
    </mat-card>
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
