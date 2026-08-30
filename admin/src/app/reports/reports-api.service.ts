import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  reportSchema,
  reportsResponseSchema,
  resolveReportRequestSchema,
  type Report,
  type ReportsQuery,
  type ReportsResponse,
  type ResolveReportRequest,
} from '@knowhub/contracts';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';

const AUTH_HTTP = { withCredentials: true } as const;

/**
 * `GET /moderation/reports` and `POST /moderation/reports/{id}/resolve`
 * (docs/05-API.md § Moderation (admin panel)).
 *
 * `resolve()`'s response is parsed against `reportSchema` — same flagged convention as
 * `TeacherApplicationsApiService#decide`: no dedicated "resolve response" shape is
 * exported, so this follows the "endpoint returns the updated resource" pattern the rest
 * of this API uses.
 *
 * `resolveReportRequestSchema` (`packages/contracts/src/reports.ts`) is `{ status }`
 * only — the contract file's own header comment flags that a resolution "note" was
 * considered and deliberately dropped: `reports` has no column to hold one, and adding
 * one is a schema change outside a contracts-only task. There is therefore no note field
 * on this screen's resolve action either; see this task's final report.
 */
@Injectable({ providedIn: 'root' })
export class ReportsApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  getReports(query: ReportsQuery = {}): Observable<ReportsResponse> {
    let params = new HttpParams();
    if (query.status !== undefined) {
      params = params.set('status', query.status);
    }
    if (query.targetType !== undefined) {
      params = params.set('targetType', query.targetType);
    }
    if (query.limit !== undefined) {
      params = params.set('limit', String(query.limit));
    }
    if (query.cursor !== undefined) {
      params = params.set('cursor', query.cursor);
    }
    return this.http
      .get<unknown>(`${this.apiBase}/v1/moderation/reports`, { ...AUTH_HTTP, params })
      .pipe(map((raw) => reportsResponseSchema.parse(raw)));
  }

  resolve(reportId: string, input: ResolveReportRequest): Observable<Report> {
    const body = resolveReportRequestSchema.parse(input);
    const url = `${this.apiBase}/v1/moderation/reports/${encodeURIComponent(reportId)}/resolve`;
    return this.http
      .post<unknown>(url, body, AUTH_HTTP)
      .pipe(map((raw) => reportSchema.parse(raw)));
  }
}
