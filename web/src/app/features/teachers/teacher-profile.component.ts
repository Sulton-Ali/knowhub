import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import type { TeacherPublicProfile } from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import { combineLatest, distinctUntilChanged, map, of, startWith, switchMap, tap } from 'rxjs';

import { TeacherApiService } from '../../api/teacher-api.service';
import { LangQueryParamsPipe } from '../../i18n/lang-query-params.pipe';
import { buildPathHreflangAlternates, buildPublicPathUrl } from '../../seo/build-public-path-seo';
import { localeFromLangQuery } from '../../seo/locale-from-query';
import { PageSeoService } from '../../seo/page-seo.service';
import { KNOWHUB_PUBLIC_ORIGIN } from '../../seo/public-origin';
import { TranslationFallbackBannerComponent } from '../content/translation-fallback-banner.component';
import { recoverLoadError } from '../content/load-stream';

@Component({
  selector: 'app-teacher-profile',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    DatePipe,
    TranslationFallbackBannerComponent,
    LangQueryParamsPipe,
  ],
  template: `
    <nav class="mb-6 text-sm">
      <a
        routerLink="/content"
        [queryParams]="null | langQueryParams"
        class="font-medium text-slate-600 hover:text-slate-900"
      >
        {{ 'content.backToFeed' | transloco }}
      </a>
    </nav>

    @if (loading()) {
      <p class="text-slate-600">{{ 'content.loading' | transloco }}</p>
    } @else if (errorCode()) {
      <p class="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
        {{ errorMessageKey() | transloco }}
      </p>
    } @else if (teacher()) {
      <header class="mb-10 space-y-2 border-b border-slate-200 pb-8">
        <h1 class="text-3xl font-semibold tracking-tight text-slate-900">
          {{ teacher()!.displayName }}
        </h1>
        @if (teacher()!.headline) {
          <p class="text-lg text-slate-700">{{ teacher()!.headline }}</p>
        }
        <p class="text-sm text-slate-500">
          {{ 'teachers.followerCount' | transloco: { count: teacher()!.followerCount } }}
        </p>
      </header>

      <section>
        <h2 class="mb-4 text-xl font-semibold text-slate-900">
          {{ 'teachers.publishedContent' | transloco }}
        </h2>
        @if (teacher()!.content.data.length === 0) {
          <p class="text-slate-600">{{ 'teachers.noPublishedContent' | transloco }}</p>
        } @else {
          <ul class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
            @for (row of teacher()!.content.data; track row.id) {
              <li class="px-4 py-5">
                @if (row.translationFallback) {
                  <app-translation-fallback-banner [translationFallback]="true" />
                }
                <a
                  [routerLink]="['/content', row.slug]"
                  [queryParams]="null | langQueryParams"
                  class="group block space-y-1"
                >
                  <h3 class="text-lg font-semibold text-slate-900 group-hover:underline">
                    {{ row.title }}
                  </h3>
                  @if (row.summary) {
                    <p class="line-clamp-2 text-sm text-slate-600">{{ row.summary }}</p>
                  }
                  @if (row.publishedAt) {
                    <p class="text-xs text-slate-500">
                      {{ row.publishedAt | date: 'mediumDate' }}
                    </p>
                  }
                </a>
              </li>
            }
          </ul>
        }
      </section>
    }
  `,
})
export class TeacherProfileComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(TeacherApiService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly pageSeo = inject(PageSeoService);
  private readonly publicOrigin = inject(KNOWHUB_PUBLIC_ORIGIN);

  readonly loading = signal(true);
  readonly errorCode = signal<string | null>(null);
  readonly teacher = signal<TeacherPublicProfile | null>(null);

  readonly errorMessageKey = computed(() => {
    const code = this.errorCode();
    return code ? `errors.${code}` : 'errors.INTERNAL_ERROR';
  });

  constructor() {
    const id$ = this.route.paramMap.pipe(
      map((params) => params.get('id') ?? ''),
      distinctUntilChanged(),
    );
    const locale$ = this.transloco.langChanges$.pipe(
      startWith(this.transloco.getActiveLang()),
      map((lang) => lang as I18nLocale),
      distinctUntilChanged(),
    );
    const langQuery$ = this.route.queryParamMap.pipe(
      map((params) => localeFromLangQuery(params.get('lang'))),
      distinctUntilChanged(),
    );

    combineLatest([id$, locale$, langQuery$])
      .pipe(
        tap(() => {
          this.loading.set(true);
          this.errorCode.set(null);
        }),
        switchMap(([id, uiLocale, langQuery]) => {
          const requestLocale = langQuery ?? uiLocale;
          if (langQuery && langQuery !== this.transloco.getActiveLang()) {
            this.transloco.setActiveLang(langQuery);
          }
          if (!id) {
            this.loading.set(false);
            this.errorCode.set('NOT_FOUND');
            this.teacher.set(null);
            return of(null);
          }
          return recoverLoadError(this.api.getById(id, requestLocale), (code) => {
            this.teacher.set(null);
            this.errorCode.set(code);
          }).pipe(map((profile) => (profile ? { profile, id, requestLocale } : null)));
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((result) => {
        if (result) {
          this.teacher.set(result.profile);
          this.errorCode.set(null);
          const path = `/teachers/${result.id}`;
          const headline = result.profile.headline?.trim() ? result.profile.headline.trim() : null;
          this.pageSeo.applyStaticPageSeo({
            documentTitle: result.profile.displayName,
            description: headline,
            canonicalUrl: buildPublicPathUrl(this.publicOrigin, path, result.requestLocale),
            hreflangAlternates: buildPathHreflangAlternates(this.publicOrigin, path),
          });
        }
        this.loading.set(false);
      });
  }
}
