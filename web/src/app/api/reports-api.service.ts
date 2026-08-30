import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  createReportRequestSchema,
  reportSchema,
  type CreateReportRequest,
  type Report,
} from '@knowhub/contracts';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';

const AUTH_HTTP = { withCredentials: true } as const;

/**
 * `docs/05-API.md` § Moderation — `POST /reports`, any signed-in user filing a report
 * against a `content | library_item | test | path` target. Every response is parsed with
 * the contract schema from `@knowhub/contracts`; this service declares no shape of its
 * own.
 */
@Injectable({ providedIn: 'root' })
export class ReportsApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  /**
   * `POST /reports`. Always `201` with the created row — no duplicate guard on the API
   * side, so this never surfaces a "you already reported this" error
   * (`packages/contracts/src/reports.ts` header comment). `401 UNAUTHENTICATED` and
   * `400 VALIDATION_FAILED` surface as `HttpErrorResponse` — the caller translates via
   * `knowhubApiErrorCode`.
   */
  file(body: CreateReportRequest): Observable<Report> {
    const parsed = createReportRequestSchema.parse(body);
    const url = `${this.apiBase}/v1/reports`;
    return this.http
      .post<unknown>(url, parsed, AUTH_HTTP)
      .pipe(map((raw) => reportSchema.parse(raw)));
  }
}
