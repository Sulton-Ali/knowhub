import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  meCertificatesResponseSchema,
  verifyCertificateResponseSchema,
  type MeCertificatesQuery,
  type MeCertificatesResponse,
  type VerifyCertificateResponse,
} from '@knowhub/contracts';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import { buildQueryParams } from './build-query-params';

const AUTH_HTTP = { withCredentials: true } as const;

/**
 * `docs/05-API.md` § Certificates — the caller's own certificates plus the public
 * verify read. Every response is parsed with the contract schema from
 * `@knowhub/contracts`; this service declares no shape of its own.
 */
@Injectable({ providedIn: 'root' })
export class CertificatesApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  /**
   * `GET /certificates/verify/{code}` — public, unauthenticated, rate-limited 60/min per
   * IP. No session cookie, no `Accept-Language`: every field is a `*_snapshot` plain
   * string, not locale-resolved content.
   */
  verify(code: string): Observable<VerifyCertificateResponse> {
    const url = `${this.apiBase}/v1/certificates/verify/${encodeURIComponent(code)}`;
    return this.http
      .get<unknown>(url)
      .pipe(map((raw) => verifyCertificateResponseSchema.parse(raw)));
  }

  /** `GET /me/certificates` — the caller's own certificates, any status, cursor-paginated. */
  listMine(query: MeCertificatesQuery = {}): Observable<MeCertificatesResponse> {
    const params = buildQueryParams(query);
    const url = `${this.apiBase}/v1/me/certificates`;
    return this.http
      .get<unknown>(url, { ...AUTH_HTTP, params })
      .pipe(map((raw) => meCertificatesResponseSchema.parse(raw)));
  }

  /**
   * `GET /certificates/{id}/download` — auth + holder, `302` to a short-lived signed
   * MinIO URL (`docs/05-API.md` § Certificates). `404 NOT_FOUND` for a wrong holder,
   * `409 CERTIFICATE_NOT_RENDERED` before the render worker has produced a PDF. Same
   * blob-download shape `AssessmentAuthoringApiService.downloadImportTemplate` uses.
   */
  download(certificateId: string): Observable<Blob> {
    const url = `${this.apiBase}/v1/certificates/${encodeURIComponent(certificateId)}/download`;
    return this.http.get(url, { ...AUTH_HTTP, responseType: 'blob' });
  }
}
