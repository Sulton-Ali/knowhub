import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  attemptResumeResponseSchema,
  attemptStartResponseSchema,
  attemptSubmitResponseSchema,
  putAnswerRequestSchema,
  type AttemptResumeResponse,
  type AttemptStartResponse,
  type AttemptSubmitResponse,
  type PutAnswerRequest,
} from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';

const AUTH_HTTP = { withCredentials: true } as const;

/**
 * `docs/05-API.md` § Assessment — taking a test.
 *
 * Every response is parsed with the contract schema from `@knowhub/contracts`; this
 * service declares no shape of its own. The start/resume schemas are `strictObject` all
 * the way down, so a body that ever carried `isCorrect`, an answer key or an
 * `explanation` would fail parsing here rather than reach a template (ADR-007).
 */
@Injectable({ providedIn: 'root' })
export class AttemptsApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  /**
   * `POST /tests/{testId}/attempts`. The locale is sent as `Accept-Language` because the
   * server freezes each question's prompt in that locale at start; resume replays the
   * frozen text and never re-resolves it.
   */
  start(testId: string, locale: I18nLocale): Observable<AttemptStartResponse> {
    const url = `${this.apiBase}/v1/tests/${encodeURIComponent(testId)}/attempts`;
    return this.http
      .post<unknown>(url, {}, { ...AUTH_HTTP, headers: { 'Accept-Language': locale } })
      .pipe(map((raw) => attemptStartResponseSchema.parse(raw)));
  }

  /** `GET /attempts/{attemptId}` — resume; the identical frozen paper plus saved answers. */
  resume(attemptId: string): Observable<AttemptResumeResponse> {
    const url = `${this.apiBase}/v1/attempts/${encodeURIComponent(attemptId)}`;
    return this.http
      .get<unknown>(url, AUTH_HTTP)
      .pipe(map((raw) => attemptResumeResponseSchema.parse(raw)));
  }

  /**
   * `PUT /attempts/{attemptId}/answers/{attemptQuestionId}` — `204`.
   *
   * The write is an idempotent upsert keyed by `attemptQuestionId`: the same body sent
   * twice lands on the same row and never appends a second one (`docs/05-API.md` § Answer
   * upsert). That is what makes the retry loop in `AnswerSaveQueue` safe by construction —
   * a retry after a timeout cannot duplicate or corrupt an answer, whether or not the
   * first request actually reached the server.
   */
  saveAnswer(
    attemptId: string,
    attemptQuestionId: string,
    body: PutAnswerRequest,
  ): Observable<void> {
    const parsed = putAnswerRequestSchema.parse(body);
    const url = `${this.apiBase}/v1/attempts/${encodeURIComponent(attemptId)}/answers/${encodeURIComponent(attemptQuestionId)}`;
    return this.http.put<void>(url, parsed, AUTH_HTTP);
  }

  /** `POST /attempts/{attemptId}/submit` — `Idempotency-Key` is required and must be a UUID. */
  submit(attemptId: string, idempotencyKey: string): Observable<AttemptSubmitResponse> {
    const url = `${this.apiBase}/v1/attempts/${encodeURIComponent(attemptId)}/submit`;
    return this.http
      .post<unknown>(url, {}, { ...AUTH_HTTP, headers: { 'Idempotency-Key': idempotencyKey } })
      .pipe(map((raw) => attemptSubmitResponseSchema.parse(raw)));
  }
}
