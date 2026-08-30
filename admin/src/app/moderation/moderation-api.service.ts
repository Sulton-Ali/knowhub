import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  moderationApproveRequestSchema,
  moderationQueueResponseSchema,
  moderationRejectRequestSchema,
  moderationReviewSchema,
  type ModerationQueueQuery,
  type ModerationQueueResponse,
  type ModerationReview,
  type ModerationTargetType,
} from '@knowhub/contracts';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import { contentDiffResponseSchema, type ContentDiffResponse } from './content-diff.schema';

const AUTH_HTTP = { withCredentials: true } as const;

export type RejectDecision = 'rejected' | 'changes_requested';

/**
 * `GET /moderation/queue`, the approve/reject decision pair, and the content revision
 * diff read (docs/05-API.md § Moderation (admin panel)).
 *
 * `getContentDiff` is isolated on purpose: `GET /moderation/content/{id}/diff` is not on
 * `main` yet (Phase 7 T4b, branch `phase-7/t4b-content-revisions`), so it validates
 * against a LOCAL schema (`content-diff.schema.ts`) instead of a `@knowhub/contracts`
 * export. Swap that one import for the real contract once T4b merges — every other method
 * here already uses the merged `moderation.ts` contract.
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
}
