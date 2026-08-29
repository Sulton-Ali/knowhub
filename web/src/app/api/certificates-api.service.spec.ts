import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import { CertificatesApiService } from './certificates-api.service';
import { knowhubApiErrorCodeAsync } from './knowhub-api-error';

const CODE = 'K7H2M9QX4T3B';

const validBody = {
  code: CODE,
  valid: true,
  holderName: 'Aziza Karimova',
  title: 'Constitutional Law — Foundations',
  issuerName: 'Prof. B. Rakhimov',
  scorePercent: 85,
  issuedAt: '2026-08-04T10:30:00.000Z',
  expiresAt: null,
  revokedAt: null,
};

describe('CertificatesApiService', () => {
  let service: CertificatesApiService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: KNOWHUB_API_BASE_URL, useValue: 'https://api.test' },
      ],
    });
    service = TestBed.inject(CertificatesApiService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  it('verifies a code with no credentials and no Accept-Language', async () => {
    const promise = new Promise((resolve) => service.verify(CODE).subscribe(resolve));

    const req = httpMock.expectOne(`https://api.test/v1/certificates/verify/${CODE}`);
    expect(req.request.method).toBe('GET');
    expect(req.request.withCredentials).toBe(false);
    req.flush(validBody);

    await expect(promise).resolves.toMatchObject({ valid: true, holderName: 'Aziza Karimova' });
    httpMock.verify();
  });

  it('rejects a body that leaks a field outside the pinned public shape', async () => {
    const leaked = { ...validBody, revocationReason: 'fraud' };
    const failure = new Promise<unknown>((resolve) =>
      service.verify(CODE).subscribe({ error: resolve }),
    );

    httpMock.expectOne(`https://api.test/v1/certificates/verify/${CODE}`).flush(leaked);

    await expect(failure).resolves.toBeInstanceOf(Error);
    httpMock.verify();
  });

  it('URL-encodes the code', async () => {
    const raw = 'has space';
    service.verify(raw).subscribe();

    const req = httpMock.expectOne(
      `https://api.test/v1/certificates/verify/${encodeURIComponent(raw)}`,
    );
    req.flush({ ...validBody, code: raw });
    httpMock.verify();
  });

  it('lists the caller’s own certificates with credentials and cursor pagination', async () => {
    const promise = new Promise((resolve) =>
      service.listMine({ cursor: 'abc', limit: 10 }).subscribe(resolve),
    );

    const req = httpMock.expectOne(
      (r) => r.url === 'https://api.test/v1/me/certificates' && r.method === 'GET',
    );
    expect(req.request.withCredentials).toBe(true);
    expect(req.request.params.get('cursor')).toBe('abc');
    expect(req.request.params.get('limit')).toBe('10');
    req.flush({
      data: [
        {
          id: '0192b2e0-0000-7000-8000-000000000c01',
          code: 'K7H2M9QX4T3B',
          testId: null,
          attemptId: null,
          holderName: 'Aziza Karimova',
          title: 'Constitutional Law',
          issuerName: 'Prof. B. Rakhimov',
          scorePercent: null,
          issuedAt: '2026-08-04T10:30:00.000Z',
          expiresAt: null,
          revokedAt: null,
          revocationReason: null,
          verificationCount: 0,
        },
      ],
      meta: { hasMore: false },
    });

    await expect(promise).resolves.toMatchObject({ data: [{ code: 'K7H2M9QX4T3B' }] });
    httpMock.verify();
  });

  it('downloads a certificate as a credentialed blob request', async () => {
    const promise = new Promise((resolve) => service.download('0192-cert').subscribe(resolve));

    const req = httpMock.expectOne('https://api.test/v1/certificates/0192-cert/download');
    expect(req.request.method).toBe('GET');
    expect(req.request.withCredentials).toBe(true);
    expect(req.request.responseType).toBe('blob');
    const blob = new Blob(['pdf-bytes']);
    req.flush(blob);

    await expect(promise).resolves.toBeInstanceOf(Blob);
    httpMock.verify();
  });

  it('surfaces CERTIFICATE_NOT_RENDERED from a real Blob-bodied 409 via knowhubApiErrorCodeAsync', async () => {
    const failure = new Promise<unknown>((resolve) =>
      service.download('0192-cert').subscribe({ error: resolve }),
    );

    const req = httpMock.expectOne('https://api.test/v1/certificates/0192-cert/download');
    const blobBody = new Blob([JSON.stringify({ error: { code: 'CERTIFICATE_NOT_RENDERED' } })], {
      type: 'application/json',
    });
    req.flush(blobBody, { status: 409, statusText: 'Conflict' });

    const error = await failure;
    expect(error).toBeInstanceOf(HttpErrorResponse);
    expect((error as HttpErrorResponse).error).toBeInstanceOf(Blob);
    await expect(knowhubApiErrorCodeAsync(error)).resolves.toBe('CERTIFICATE_NOT_RENDERED');
    httpMock.verify();
  });

  it('falls back to the generic code for a malformed (non-JSON) Blob error body', async () => {
    const failure = new Promise<unknown>((resolve) =>
      service.download('0192-cert').subscribe({ error: resolve }),
    );

    const req = httpMock.expectOne('https://api.test/v1/certificates/0192-cert/download');
    const blobBody = new Blob(['<html>not json</html>'], { type: 'text/html' });
    req.flush(blobBody, { status: 500, statusText: 'Internal Server Error' });

    const error = await failure;
    await expect(knowhubApiErrorCodeAsync(error)).resolves.toBe('INTERNAL_ERROR');
    httpMock.verify();
  });
});
