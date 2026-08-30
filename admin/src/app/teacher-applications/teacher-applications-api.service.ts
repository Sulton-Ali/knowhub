import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  decideTeacherApplicationRequestSchema,
  teacherApplicationSchema,
  teacherApplicationsResponseSchema,
  type DecideTeacherApplicationRequest,
  type TeacherApplication,
  type TeacherApplicationsQuery,
  type TeacherApplicationsResponse,
} from '@knowhub/contracts';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';

const AUTH_HTTP = { withCredentials: true } as const;

/**
 * `GET /moderation/applications` and `POST /moderation/applications/{id}/decide`
 * (docs/05-API.md § Moderation (admin panel)).
 *
 * `decide()`'s response is parsed against `teacherApplicationSchema` — the doc and
 * `packages/contracts/src/teacher-applications.ts` do not export a dedicated
 * "decide response" shape, so this follows the same convention every other
 * decision/mutation endpoint in this API uses (`POST /admin/users/{id}/roles` "Response
 * is the user's updated `adminUserSchema` row", `POST /badges/{id}/award`): the endpoint
 * returns the updated resource, here the decided `teacher_applications` row. Flagged
 * judgment call, not a gap — `teacherApplicationSchema` already carries every field this
 * screen reads back (`status`, `reason`, `reviewedAt`), and `.parse()` fails loudly if a
 * future server response disagrees.
 */
@Injectable({ providedIn: 'root' })
export class TeacherApplicationsApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  getApplications(query: TeacherApplicationsQuery = {}): Observable<TeacherApplicationsResponse> {
    let params = new HttpParams();
    if (query.status !== undefined) {
      params = params.set('status', query.status);
    }
    if (query.limit !== undefined) {
      params = params.set('limit', String(query.limit));
    }
    if (query.cursor !== undefined) {
      params = params.set('cursor', query.cursor);
    }
    return this.http
      .get<unknown>(`${this.apiBase}/v1/moderation/applications`, { ...AUTH_HTTP, params })
      .pipe(map((raw) => teacherApplicationsResponseSchema.parse(raw)));
  }

  decide(
    applicationId: string,
    input: DecideTeacherApplicationRequest,
  ): Observable<TeacherApplication> {
    const body = decideTeacherApplicationRequestSchema.parse(input);
    const url = `${this.apiBase}/v1/moderation/applications/${encodeURIComponent(applicationId)}/decide`;
    return this.http
      .post<unknown>(url, body, AUTH_HTTP)
      .pipe(map((raw) => teacherApplicationSchema.parse(raw)));
  }
}
