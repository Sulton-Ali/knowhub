import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import type { VerifyCertificateResponse } from '@knowhub/contracts';
import { distinctUntilChanged, map, of, switchMap } from 'rxjs';

import { CertificatesApiService } from '../../api/certificates-api.service';
import { recoverLoadError } from '../content/load-stream';

/**
 * What the response actually means for display, derived from `valid` and `revokedAt`
 * (`docs/05-API.md` § Certificates). A revoked certificate always carries `revokedAt`; an
 * expired one is `valid: false` with `revokedAt` still `null` — the two invalid shapes
 * are told apart by that field alone, never guessed from `expiresAt` vs the client clock
 * (hard rule 4 — never trust client time, and the server has already made this call).
 */
type VerifyOutcome = 'valid' | 'revoked' | 'expired';

/**
 * `/verify/:code` — the public, session-free page every certificate's QR code encodes
 * (`docs/03-ARCHITECTURE.md` § 5, `https://knowhub.app/verify/{code}`). Calls the public
 * `GET /certificates/verify/{code}` and renders one of: valid, revoked, expired, not
 * found, or rate-limited. No auth, no cookies, no nav entry — this is a destination page
 * reached by a QR scan or a shared link, not a browsing surface.
 *
 * A wrong or typo'd code is an in-page "not found" state, not a router 404 — the URL
 * shape itself (`/verify/:code`) is always legitimate, only the code inside it may not
 * resolve to an issued certificate.
 */
@Component({
  selector: 'app-certificate-verify',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, DatePipe],
  template: `
    <section class="mx-auto max-w-xl space-y-6">
      <h1 class="text-2xl font-semibold tracking-tight text-ink">
        {{ 'certificateVerify.heading' | transloco }}
      </h1>

      @if (loading()) {
        <p class="text-sm text-muted" data-testid="verify-loading">
          {{ 'certificateVerify.loading' | transloco }}
        </p>
      } @else if (outcome() === 'valid') {
        <div
          class="space-y-4 rounded-card border border-emerald-200 bg-emerald-50 p-5 shadow-card"
          data-testid="verify-valid"
        >
          <p class="text-sm font-semibold uppercase tracking-wide text-emerald-800">
            {{ 'certificateVerify.valid.badge' | transloco }}
          </p>
          <dl class="grid gap-3 text-sm text-[#344054] sm:grid-cols-2">
            <div>
              <dt class="font-medium text-ink">
                {{ 'certificateVerify.valid.holderLabel' | transloco }}
              </dt>
              <dd data-testid="verify-holder-name">{{ result()!.holderName }}</dd>
            </div>
            <div>
              <dt class="font-medium text-ink">
                {{ 'certificateVerify.valid.titleLabel' | transloco }}
              </dt>
              <dd data-testid="verify-title">{{ result()!.title }}</dd>
            </div>
            <div>
              <dt class="font-medium text-ink">
                {{ 'certificateVerify.valid.issuerLabel' | transloco }}
              </dt>
              <dd data-testid="verify-issuer-name">{{ result()!.issuerName }}</dd>
            </div>
            @if (result()!.scorePercent !== null) {
              <div>
                <dt class="font-medium text-ink">
                  {{ 'certificateVerify.valid.scoreLabel' | transloco }}
                </dt>
                <dd data-testid="verify-score">
                  {{
                    'certificateVerify.valid.scoreValue'
                      | transloco: { score: result()!.scorePercent }
                  }}
                </dd>
              </div>
            }
            <div>
              <dt class="font-medium text-ink">
                {{ 'certificateVerify.valid.issuedLabel' | transloco }}
              </dt>
              <dd data-testid="verify-issued-at">{{ result()!.issuedAt | date: 'mediumDate' }}</dd>
            </div>
            @if (result()!.expiresAt) {
              <div>
                <dt class="font-medium text-ink">
                  {{ 'certificateVerify.valid.expiresLabel' | transloco }}
                </dt>
                <dd data-testid="verify-expires-at">
                  {{ result()!.expiresAt | date: 'mediumDate' }}
                </dd>
              </div>
            }
          </dl>
        </div>
      } @else if (outcome() === 'revoked') {
        <div
          class="space-y-2 rounded-card border border-red-200 bg-red-50 p-5 shadow-card"
          data-testid="verify-revoked"
        >
          <p class="text-sm font-semibold uppercase tracking-wide text-red-800">
            {{ 'certificateVerify.revoked.badge' | transloco }}
          </p>
          <p class="text-sm text-red-950">{{ 'certificateVerify.revoked.message' | transloco }}</p>
          <p class="text-sm text-red-950">
            {{ 'certificateVerify.revoked.dateLabel' | transloco }}:
            <span data-testid="verify-revoked-at">{{
              result()!.revokedAt | date: 'mediumDate'
            }}</span>
          </p>
        </div>
      } @else if (outcome() === 'expired') {
        <div
          class="space-y-2 rounded-card border border-amber-200 bg-amber-50 p-5 shadow-card"
          data-testid="verify-expired"
        >
          <p class="text-sm font-semibold uppercase tracking-wide text-amber-800">
            {{ 'certificateVerify.expired.badge' | transloco }}
          </p>
          <p class="text-sm text-amber-950">
            {{ 'certificateVerify.expired.message' | transloco }}
          </p>
          <p class="text-sm text-amber-950">
            {{ 'certificateVerify.expired.dateLabel' | transloco }}:
            <span data-testid="verify-expired-at">{{
              result()!.expiresAt | date: 'mediumDate'
            }}</span>
          </p>
        </div>
      } @else if (errorCode() === 'NOT_FOUND') {
        <div
          class="space-y-2 rounded-card border border-border bg-surface p-5 shadow-card"
          data-testid="verify-not-found"
        >
          <p class="text-lg font-semibold text-ink">
            {{ 'certificateVerify.notFound.title' | transloco }}
          </p>
          <p class="text-sm text-muted">
            {{ 'certificateVerify.notFound.message' | transloco }}
          </p>
        </div>
      } @else if (errorCode() === 'RATE_LIMITED') {
        <div
          class="space-y-2 rounded-card border border-border bg-surface p-5 shadow-card"
          data-testid="verify-rate-limited"
        >
          <p class="text-lg font-semibold text-ink">
            {{ 'certificateVerify.rateLimited.title' | transloco }}
          </p>
          <p class="text-sm text-muted">
            {{ 'certificateVerify.rateLimited.message' | transloco }}
          </p>
        </div>
      } @else if (errorCode()) {
        <div
          class="space-y-2 rounded-card border border-border bg-surface p-5 shadow-card"
          data-testid="verify-error"
        >
          <p class="text-lg font-semibold text-ink">
            {{ 'certificateVerify.genericErrorTitle' | transloco }}
          </p>
          <p class="text-sm text-muted" data-testid="verify-error-message">
            {{ 'errors.' + errorCode() | transloco }}
          </p>
        </div>
      }
    </section>
  `,
})
export class CertificateVerifyComponent {
  private readonly api = inject(CertificatesApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  readonly loading = signal(true);
  readonly errorCode = signal<string | null>(null);
  readonly result = signal<VerifyCertificateResponse | null>(null);

  /**
   * `null` while loading or on an error path. Otherwise derived purely from `valid` and
   * `revokedAt` — never from comparing `expiresAt` against the browser clock, which would
   * be exactly the client-time trust this app never grants itself.
   */
  readonly outcome = computed<VerifyOutcome | null>(() => {
    const response = this.result();
    if (!response) {
      return null;
    }
    if (!response.valid) {
      return response.revokedAt !== null ? 'revoked' : 'expired';
    }
    return 'valid';
  });

  constructor() {
    this.route.paramMap
      .pipe(
        map((params) => params.get('code') ?? ''),
        distinctUntilChanged(),
        switchMap((code) => {
          this.loading.set(true);
          this.errorCode.set(null);
          this.result.set(null);
          if (!code) {
            this.loading.set(false);
            this.errorCode.set('NOT_FOUND');
            return of(null);
          }
          return recoverLoadError(this.api.verify(code), (errCode) => {
            this.result.set(null);
            this.errorCode.set(errCode);
          });
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((response) => {
        if (response) {
          this.result.set(response);
        }
        this.loading.set(false);
      });
  }
}
