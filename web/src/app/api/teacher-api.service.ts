import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { teacherPublicProfileSchema, type TeacherPublicProfile } from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import { map, Observable } from 'rxjs';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';

@Injectable({ providedIn: 'root' })
export class TeacherApiService {
  private readonly http = inject(HttpClient);
  private readonly apiBase = inject(KNOWHUB_API_BASE_URL);

  getById(id: string, locale: I18nLocale): Observable<TeacherPublicProfile> {
    const url = `${this.apiBase}/v1/teachers/${encodeURIComponent(id)}`;
    return this.http
      .get<unknown>(url, { headers: { 'Accept-Language': locale } })
      .pipe(map((body) => teacherPublicProfileSchema.parse(body)));
  }
}
