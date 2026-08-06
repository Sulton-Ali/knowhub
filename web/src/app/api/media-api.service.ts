import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  mediaAssetResponseSchema,
  uploadIntentRequestSchema,
  uploadIntentResponseSchema,
  type MediaAssetResponse,
  type UploadIntentRequest,
  type UploadIntentResponse,
} from '@knowhub/contracts';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';

const AUTH_HTTP = { withCredentials: true } as const;

@Injectable({ providedIn: 'root' })
export class MediaApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  createUploadIntent(
    idempotencyKey: string,
    body: UploadIntentRequest,
  ): Observable<UploadIntentResponse> {
    const parsed = uploadIntentRequestSchema.parse(body);
    return this.http
      .post<unknown>(`${this.apiBase}/v1/media/upload-intent`, parsed, {
        ...AUTH_HTTP,
        headers: { 'Idempotency-Key': idempotencyKey },
      })
      .pipe(map((raw) => uploadIntentResponseSchema.parse(raw)));
  }

  completeUpload(mediaId: string): Observable<void> {
    const url = `${this.apiBase}/v1/media/${encodeURIComponent(mediaId)}/complete`;
    return this.http.post<void>(url, {}, AUTH_HTTP);
  }

  getAsset(mediaId: string): Observable<MediaAssetResponse> {
    const url = `${this.apiBase}/v1/media/${encodeURIComponent(mediaId)}`;
    return this.http
      .get<unknown>(url, AUTH_HTTP)
      .pipe(map((raw) => mediaAssetResponseSchema.parse(raw)));
  }
}
