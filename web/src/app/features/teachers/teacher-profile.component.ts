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
        class="font-medium text-muted hover:text-ink"
      >
        {{ 'content.backToFeed' | transloco }}
      </a>
    </nav>

    @if (loading()) {
      <p class="text-sm text-muted">{{ 'content.loading' | transloco }}</p>
    } @else if (errorCode()) {
      <p
        class="rounded-card border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
        data-testid="teacher-profile-error"
      >
        {{ errorMessageKey() | transloco }}
      </p>
    } @else if (teacher()) {
      <header class="mb-10 space-y-2 border-b border-subtle pb-8">
        <h1 class="text-3xl font-semibold tracking-tight text-ink">
          {{ teacher()!.displayName }}
        </h1>
        @if (teacher()!.headline) {
          <p class="text-lg text-muted">{{ teacher()!.headline }}</p>
        }
        <p class="text-sm text-faint">
          {{ 'teachers.followerCount' | transloco: { count: teacher()!.followerCount } }}
        </p>
      </header>

      <section>
        <h2 class="mb-4 text-xl font-semibold tracking-tight text-ink">
          {{ 'teachers.publishedContent' | transloco }}
        </h2>
        @if (teacher()!.content.data.length === 0) {
          <div
            class="flex flex-col items-center gap-3 rounded-card border border-border bg-surface px-6 py-16 text-center shadow-card"
            data-testid="teacher-profile-empty"
          >
            <div class="flex h-10 w-10 items-center justify-center rounded-full bg-accent-subtle">
              <svg
                width="20"
                height="20"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
                class="text-accent"
                aria-hidden="true"
              >
                <path
                  d="M4 4.5A1.5 1.5 0 0 1 5.5 3h9A1.5 1.5 0 0 1 16 4.5v11a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 4 15.5Z"
                />
                <path d="M7 7.5h6M7 10.5h6M7 13.5h3" />
              </svg>
            </div>
            <p class="text-sm font-semibold text-ink">
              {{ 'teachers.noPublishedContent' | transloco }}
            </p>
            <p class="text-[13px] text-muted">
              {{ 'teachers.noPublishedContentHint' | transloco }}
            </p>
          </div>
        } @else {
          <div
            class="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3"
            data-testid="teacher-profile-content"
          >
            @for (row of teacher()!.content.data; track row.id) {
              <div
                class="flex flex-col overflow-hidden rounded-card border border-border bg-surface shadow-card"
                data-testid="teacher-profile-content-card"
              >
                @if (row.translationFallback) {
                  <div class="px-4 pt-4">
                    <app-translation-fallback-banner [translationFallback]="true" />
                  </div>
                }
                <a
                  [routerLink]="['/content', row.slug]"
                  [queryParams]="null | langQueryParams"
                  class="group flex flex-1 flex-col gap-2 p-4"
                >
                  <h3
                    class="text-[15px] leading-snug font-semibold text-ink group-hover:text-accent"
                  >
                    {{ row.title }}
                  </h3>
                  @if (row.summary) {
                    <p class="line-clamp-2 text-[13px] text-muted">{{ row.summary }}</p>
                  }
                  @if (row.publishedAt) {
                    <p class="mt-auto text-[13px] text-muted">
                      {{ row.publishedAt | date: 'mediumDate' }}
                    </p>
                  }
                </a>
              </div>
            }
          </div>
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
