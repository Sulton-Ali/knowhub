import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';

import { resolveAuthErrorTranslocoKey } from './auth-error-code';
import { AuthSessionService } from './auth-session.service';
import { RETURN_URL_QUERY_PARAM, sanitizeReturnUrl } from './return-url';

@Component({
  selector: 'app-sign-in',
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
        <mat-card-title>{{ 'auth.signIn.title' | transloco }}</mat-card-title>
      </mat-card-header>
      <mat-card-content class="flex flex-col gap-4 pt-4">
        <form class="flex flex-col gap-4" [formGroup]="form" (ngSubmit)="submit()">
          <mat-form-field appearance="outline">
            <mat-label>{{ 'auth.signIn.email' | transloco }}</mat-label>
            <input matInput type="email" autocomplete="email" formControlName="email" />
          </mat-form-field>

          <mat-form-field appearance="outline">
            <mat-label>{{ 'auth.signIn.password' | transloco }}</mat-label>
            <input
              matInput
              type="password"
              autocomplete="current-password"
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
            {{ 'auth.signIn.submit' | transloco }}
          </button>
        </form>

        <a routerLink="/auth/forgot-password">{{ 'auth.signIn.forgotPassword' | transloco }}</a>
        <p class="text-sm">
          {{ 'auth.signIn.noAccount' | transloco }}
          <a routerLink="/auth/sign-up">{{ 'auth.signIn.signUpLink' | transloco }}</a>
        </p>
      </mat-card-content>
    </mat-card>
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
