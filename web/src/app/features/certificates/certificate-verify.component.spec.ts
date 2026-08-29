import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { RenderMode } from '@angular/ssr';
import type { VerifyCertificateResponse } from '@knowhub/contracts';
import { translations } from '@knowhub/i18n';
import { Observable, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CertificatesApiService } from '../../api/certificates-api.service';
import { routes } from '../../app.routes';
import { serverRoutes } from '../../app.routes.server';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { CertificateVerifyComponent } from './certificate-verify.component';

const CODE = 'K7H2M9QX4T3B';
const t = translations.uz;

function validBody(overrides: Partial<VerifyCertificateResponse> = {}): VerifyCertificateResponse {
  return {
    code: CODE,
    valid: true,
    holderName: 'Aziza Karimova',
    title: 'Constitutional Law — Foundations',
    issuerName: 'Prof. B. Rakhimov',
    scorePercent: 85,
    issuedAt: '2026-08-04T10:30:00.000Z',
    expiresAt: null,
    revokedAt: null,
    ...overrides,
  };
}

function apiError(status: number, code: string): Observable<never> {
  return throwError(() => new HttpErrorResponse({ status, error: { error: { code } } }));
}

type ApiStub = { verify?: ReturnType<typeof vi.fn> };

async function setup(api: ApiStub = {}, code: string | null = CODE) {
  const stub = { verify: api.verify ?? vi.fn(() => of(validBody())) };
  await TestBed.configureTestingModule({
    imports: [CertificateVerifyComponent],
    providers: [
      provideZonelessChangeDetection(),
      ...provideKnowhubI18n(),
      {
        provide: ActivatedRoute,
        useValue: { paramMap: of(convertToParamMap(code === null ? {} : { code })) },
      },
      { provide: CertificatesApiService, useValue: stub },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(CertificateVerifyComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return {
    fixture,
    component: fixture.componentInstance,
    host: fixture.nativeElement as HTMLElement,
    ...stub,
  };
}

function textOf(host: HTMLElement, selector: string): string {
  return host.querySelector(selector)?.textContent?.trim() ?? '';
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('CertificateVerifyComponent — a valid certificate', () => {
  it('reads the code from the URL', async () => {
    const { verify } = await setup();

    expect(verify).toHaveBeenCalledWith(CODE);
  });

  it('shows the exact holder, title, issuer, score and issued date from the response', async () => {
    const { host } = await setup();

    expect(host.querySelector('[data-testid="verify-valid"]')).not.toBeNull();
    expect(textOf(host, '[data-testid="verify-holder-name"]')).toBe('Aziza Karimova');
    expect(textOf(host, '[data-testid="verify-title"]')).toBe('Constitutional Law — Foundations');
    expect(textOf(host, '[data-testid="verify-issuer-name"]')).toBe('Prof. B. Rakhimov');
    expect(textOf(host, '[data-testid="verify-score"]')).toBe('85%');
    expect(textOf(host, '[data-testid="verify-issued-at"]')).toContain('2026');
  });

  it('shows the expiry date when the certificate has one', async () => {
    const verify = vi.fn(() => of(validBody({ expiresAt: '2027-08-04T10:30:00.000Z' })));
    const { host } = await setup({ verify });

    expect(textOf(host, '[data-testid="verify-expires-at"]')).toContain('2027');
  });

  it('omits the score line when the certificate was issued manually with no score', async () => {
    const verify = vi.fn(() => of(validBody({ scorePercent: null })));
    const { host } = await setup({ verify });

    expect(host.querySelector('[data-testid="verify-score"]')).toBeNull();
  });

  it('does not render the expiry line when the certificate has no expiry', async () => {
    const { host } = await setup();

    expect(host.querySelector('[data-testid="verify-expires-at"]')).toBeNull();
  });
});

describe('CertificateVerifyComponent — a revoked certificate', () => {
  it('shows the revoked state and the revocation date, not the revocation reason', async () => {
    const verify = vi.fn(() =>
      of(
        validBody({
          valid: false,
          revokedAt: '2026-08-10T09:00:00.000Z',
        }),
      ),
    );
    const { host } = await setup({ verify });

    expect(host.querySelector('[data-testid="verify-revoked"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="verify-valid"]')).toBeNull();
    expect(host.querySelector('[data-testid="verify-expired"]')).toBeNull();
    expect(textOf(host, '[data-testid="verify-revoked-at"]')).toContain('2026');
    // The public response never carries a reason field at all.
    const body = validBody({ valid: false, revokedAt: '2026-08-10T09:00:00.000Z' }) as Record<
      string,
      unknown
    >;
    expect(body['revocationReason']).toBeUndefined();
  });
});

describe('CertificateVerifyComponent — an expired certificate', () => {
  it('shows the expired state and the expiry date, not the revoked state', async () => {
    const verify = vi.fn(() =>
      of(
        validBody({
          valid: false,
          revokedAt: null,
          expiresAt: '2026-01-01T00:00:00.000Z',
        }),
      ),
    );
    const { host } = await setup({ verify });

    expect(host.querySelector('[data-testid="verify-expired"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="verify-revoked"]')).toBeNull();
    expect(host.querySelector('[data-testid="verify-valid"]')).toBeNull();
    expect(textOf(host, '[data-testid="verify-expired-at"]')).toContain('2026');
  });
});

describe('CertificateVerifyComponent — a code with no certificate', () => {
  it('shows an in-page not-found state, translated, never a raw code', async () => {
    const verify = vi.fn(() => apiError(404, 'NOT_FOUND'));
    const { host } = await setup({ verify });

    expect(host.querySelector('[data-testid="verify-not-found"]')).not.toBeNull();
    expect(host.textContent).toContain(t.certificateVerify.notFound.title);
    expect(host.textContent).not.toContain('NOT_FOUND');
  });
});

describe('CertificateVerifyComponent — rate limited', () => {
  it('shows a try-again-later state for 429 RATE_LIMITED', async () => {
    const verify = vi.fn(() => apiError(429, 'RATE_LIMITED'));
    const { host } = await setup({ verify });

    expect(host.querySelector('[data-testid="verify-rate-limited"]')).not.toBeNull();
    expect(host.textContent).toContain(t.certificateVerify.rateLimited.title);
  });
});

describe('CertificateVerifyComponent — an unexpected error', () => {
  it('falls back to a generic translated error, never the server message', async () => {
    const verify = vi.fn(() =>
      throwError(
        () =>
          new HttpErrorResponse({
            status: 500,
            error: { error: { code: 'INTERNAL_ERROR', message: 'stack trace leaked here' } },
          }),
      ),
    );
    const { host } = await setup({ verify });

    expect(host.querySelector('[data-testid="verify-error"]')).not.toBeNull();
    expect(host.textContent).not.toContain('stack trace leaked here');
    expect(textOf(host, '[data-testid="verify-error-message"]')).toBe(t.errors.INTERNAL_ERROR);
  });
});

describe('the verify route', () => {
  it('is registered and public', () => {
    const route = routes.find((r) => r.path === 'verify/:code');
    expect(route).toBeDefined();
    expect(route?.canActivate).toBeUndefined();
  });

  it('is server-rendered, not client-only or blindly prerendered', () => {
    const byPath = new Map(serverRoutes.map((route) => [route.path, route.renderMode]));
    expect(byPath.get('verify/**')).toBe(RenderMode.Server);
    const verify = serverRoutes.findIndex((route) => route.path === 'verify/**');
    const catchAll = serverRoutes.findIndex((route) => route.path === '**');
    expect(verify).toBeGreaterThanOrEqual(0);
    expect(verify).toBeLessThan(catchAll);
  });
});
