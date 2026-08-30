import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  contentDiffResponseSchema,
  moderationApproveRequestSchema,
  moderationDetailItemSchema,
  moderationQueueResponseSchema,
  moderationRejectRequestSchema,
  moderationReviewSchema,
  type ContentDiffResponse,
  type ModerationDetailItem,
  type ModerationQueueQuery,
  type ModerationQueueResponse,
  type ModerationReview,
  type ModerationTargetType,
} from '@knowhub/contracts';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';

const AUTH_HTTP = { withCredentials: true } as const;

export type RejectDecision = 'rejected' | 'changes_requested';

/**
 * `GET /moderation/queue`, the approve/reject decision pair, the per-target detail read
 * and the content revision diff read (docs/05-API.md § Moderation (admin panel)).
 */
@Injectable({ providedIn: 'root' })
export class ModerationApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  getQueue(query: ModerationQueueQuery = {}): Observable<ModerationQueueResponse> {
    let params = new HttpParams();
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
      .get<unknown>(`${this.apiBase}/v1/moderation/queue`, { ...AUTH_HTTP, params })
      .pipe(map((raw) => moderationQueueResponseSchema.parse(raw)));
  }

  approve(targetType: ModerationTargetType, targetId: string): Observable<ModerationReview> {
    const body = moderationApproveRequestSchema.parse({});
    const url = `${this.apiBase}/v1/moderation/${targetType}/${encodeURIComponent(targetId)}/approve`;
    return this.http
      .post<unknown>(url, body, AUTH_HTTP)
      .pipe(map((raw) => moderationReviewSchema.parse(raw)));
  }

  reject(
    targetType: ModerationTargetType,
    targetId: string,
    input: { reason: string; decision?: RejectDecision },
  ): Observable<ModerationReview> {
    const body = moderationRejectRequestSchema.parse(input);
    const url = `${this.apiBase}/v1/moderation/${targetType}/${encodeURIComponent(targetId)}/reject`;
    return this.http
      .post<unknown>(url, body, AUTH_HTTP)
      .pipe(map((raw) => moderationReviewSchema.parse(raw)));
  }

  getContentDiff(contentId: string): Observable<ContentDiffResponse> {
    const url = `${this.apiBase}/v1/moderation/content/${encodeURIComponent(contentId)}/diff`;
    return this.http
      .get<unknown>(url, AUTH_HTTP)
      .pipe(map((raw) => contentDiffResponseSchema.parse(raw)));
  }

  getDetail(targetType: ModerationTargetType, targetId: string): Observable<ModerationDetailItem> {
    const url = `${this.apiBase}/v1/moderation/${targetType}/${encodeURIComponent(targetId)}`;
    return this.http
      .get<unknown>(url, AUTH_HTTP)
      .pipe(map((raw) => moderationDetailItemSchema.parse(raw)));
  }
}
