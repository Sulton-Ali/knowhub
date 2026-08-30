import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  applyTeacherRequestSchema,
  meTeacherApplicationSchema,
  teacherApplicationSchema,
  type ApplyTeacherRequest,
  type MeTeacherApplication,
  type TeacherApplication,
} from '@knowhub/contracts';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';

const AUTH_HTTP = { withCredentials: true } as const;

/**
 * `docs/05-API.md` § Moderation — `POST`/`GET /me/teacher-application`, the applicant's
 * own side of applying to teach. Every response is parsed with the contract schema from
 * `@knowhub/contracts`; this service declares no shape of its own.
 */
@Injectable({ providedIn: 'root' })
export class TeacherApplicationApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  /**
   * `POST /me/teacher-application`. `409 TEACHER_APPLICATION_ALREADY_PENDING`,
   * `409 TEACHER_ALREADY_VERIFIED`, `403 ACCOUNT_NOT_ACTIVE` surface as `HttpErrorResponse`
   * — the caller translates via `knowhubApiErrorCode`.
   */
  apply(body: ApplyTeacherRequest): Observable<TeacherApplication> {
    const parsed = applyTeacherRequestSchema.parse(body);
    const url = `${this.apiBase}/v1/me/teacher-application`;
    return this.http
      .post<unknown>(url, parsed, AUTH_HTTP)
      .pipe(map((raw) => teacherApplicationSchema.parse(raw)));
  }

  /**
   * `GET /me/teacher-application` — the caller's LATEST application, narrowed to
   * `id`/`status`/`reason`/`createdAt`/`reviewedAt`. `404 NOT_FOUND` when the caller has
   * never applied — the caller distinguishes that from a real failure via
   * `knowhubApiErrorCode`.
   */
  getMine(): Observable<MeTeacherApplication> {
    const url = `${this.apiBase}/v1/me/teacher-application`;
    return this.http
      .get<unknown>(url, AUTH_HTTP)
      .pipe(map((raw) => meTeacherApplicationSchema.parse(raw)));
  }
}
