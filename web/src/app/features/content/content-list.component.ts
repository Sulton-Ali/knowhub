import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  signal,
  computed,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import type { ContentListItem } from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import { distinctUntilChanged, combineLatest, map, startWith, switchMap, tap } from 'rxjs';

import { ContentApiService } from '../../api/content-api.service';
import { LangQueryParamsPipe } from '../../i18n/lang-query-params.pipe';
import { buildPathHreflangAlternates, buildPublicPathUrl } from '../../seo/build-public-path-seo';
import { localeFromLangQuery } from '../../seo/locale-from-query';
import { PageSeoService } from '../../seo/page-seo.service';
import { KNOWHUB_PUBLIC_ORIGIN } from '../../seo/public-origin';
import { ContentCoverPictureComponent } from './content-cover-picture.component';
import { TranslationFallbackBannerComponent } from './translation-fallback-banner.component';
import { recoverLoadError } from './load-stream';

@Component({
  selector: 'app-content-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    DatePipe,
    TranslationFallbackBannerComponent,
    LangQueryParamsPipe,
    ContentCoverPictureComponent,
  ],
  template: `
    <header class="mb-8 space-y-2">
      <h1 class="text-3xl font-semibold tracking-tight text-ink">
        {{ 'content.feedTitle' | transloco }}
      </h1>
      <p class="text-muted">{{ 'content.feedSubtitle' | transloco }}</p>
    </header>

    @if (loading()) {
      <p class="text-sm text-muted">{{ 'content.loading' | transloco }}</p>
    } @else if (errorCode()) {
      <p
        class="rounded-card border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
        data-testid="content-list-error"
      >
        {{ errorMessageKey() | transloco }}
      </p>
    } @else if (items().length === 0) {
      <div
        class="flex flex-col items-center gap-3 rounded-card border border-border bg-surface px-6 py-16 text-center shadow-card"
        data-testid="content-list-empty"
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
        <p class="text-sm font-semibold text-ink">{{ 'content.feedEmpty' | transloco }}</p>
        <p class="text-[13px] text-muted">{{ 'content.feedEmptyHint' | transloco }}</p>
      </div>
    } @else {
      <div class="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3" data-testid="content-list">
        @for (row of items(); track row.id) {
          <div
            class="flex flex-col overflow-hidden rounded-card border border-border bg-surface shadow-card"
            data-testid="content-list-card"
          >
            @if (row.translationFallback) {
              <div class="px-4 pt-4">
                <app-translation-fallback-banner [translationFallback]="true" />
              </div>
            }
            <a
              [routerLink]="['/content', row.slug]"
              [queryParams]="null | langQueryParams"
              class="group flex flex-1 flex-col"
            >
              @if (row.cover) {
                <div class="h-[150px] w-full">
                  <app-content-cover-picture [cover]="row.cover" [alt]="row.title" />
                </div>
              } @else {
                <div
                  class="flex h-[150px] w-full items-center justify-center bg-gradient-to-br"
                  [class]="placeholderClass(row.type)"
                >
                  @switch (row.type) {
                    @case ('video') {
                      <svg
                        width="40"
                        height="40"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.3"
                        class="text-accent-hover"
                        aria-hidden="true"
                      >
                        <rect x="3" y="5" width="18" height="14" rx="2"></rect>
                        <path
                          d="M10 9.5 L14.5 12 L10 14.5 Z"
                          fill="currentColor"
                          stroke="none"
                        ></path>
                      </svg>
                    }
                    @case ('photo_gallery') {
                      <svg
                        width="40"
                        height="40"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.3"
                        class="text-amber-700"
                        aria-hidden="true"
                      >
                        <rect x="3" y="4" width="18" height="16" rx="2"></rect>
                        <circle cx="9" cy="10" r="2"></circle>
                        <path d="M3 17 L8 13 L12 16 L16 12 L21 16"></path>
                      </svg>
                    }
                    @default {
                      <svg
                        width="40"
                        height="40"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.3"
                        class="text-emerald-700"
                        aria-hidden="true"
                      >
                        <path d="M4 19 V6 C4 5 5 4 6 4 H11 V20 H6 C5 20 4 20 4 19 Z"></path>
                        <path d="M20 19 V6 C20 5 19 4 18 4 H13 V20 H18 C19 20 20 20 20 19 Z"></path>
                      </svg>
                    }
                  }
                </div>
              }
              <div class="flex flex-1 flex-col gap-2 p-4">
                <span class="text-[11px] font-semibold tracking-wider text-faint uppercase">
                  {{ typeLabelKey(row.type) | transloco }}
                </span>
                <h2 class="text-[15px] leading-snug font-semibold text-ink group-hover:text-accent">
                  {{ row.title }}
                </h2>
                @if (row.summary) {
                  <p class="line-clamp-2 text-[13px] text-muted">{{ row.summary }}</p>
                }
                @if (row.publishedAt) {
                  <p class="mt-auto text-[13px] text-muted">
                    {{ row.publishedAt | date: 'mediumDate' }}
                  </p>
                }
              </div>
            </a>
          </div>
        }
      </div>
    }
  `,
})
export class ContentListComponent {
  private readonly api = inject(ContentApiService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly pageSeo = inject(PageSeoService);
  private readonly publicOrigin = inject(KNOWHUB_PUBLIC_ORIGIN);

  readonly loading = signal(true);
  readonly errorCode = signal<string | null>(null);
  readonly items = signal<ContentListItem[]>([]);

  readonly errorMessageKey = computed(() => {
    const code = this.errorCode();
    return code ? `errors.${code}` : 'errors.INTERNAL_ERROR';
  });

  constructor() {
    const langQuery$ = this.route.queryParamMap.pipe(
      map((params) => localeFromLangQuery(params.get('lang'))),
      distinctUntilChanged(),
    );
    const locale$ = this.transloco.langChanges$.pipe(
      startWith(this.transloco.getActiveLang()),
      map((lang) => lang as I18nLocale),
      distinctUntilChanged(),
    );

    combineLatest([locale$, langQuery$])
      .pipe(
        tap(([, langQuery]) => {
          if (langQuery && langQuery !== this.transloco.getActiveLang()) {
            this.transloco.setActiveLang(langQuery);
          }
          this.loading.set(true);
          this.errorCode.set(null);
        }),
        switchMap(([uiLocale, langQuery]) => {
          const requestLocale = langQuery ?? uiLocale;
          this.applyFeedSeo(requestLocale);
          return recoverLoadError(this.api.list({}, requestLocale), (code) => {
            this.items.set([]);
            this.errorCode.set(code);
          });
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((response) => {
        if (response) {
          this.items.set(response.data);
          this.errorCode.set(null);
        }
        this.loading.set(false);
      });
  }

  typeLabelKey(type: ContentListItem['type']): string {
    if (type === 'video') return 'content.typeVideo';
    if (type === 'photo_gallery') return 'content.typeGallery';
    return 'content.typePost';
  }

  placeholderClass(type: ContentListItem['type']): string {
    if (type === 'video') return 'from-indigo-100 to-indigo-200';
    if (type === 'photo_gallery') return 'from-amber-100 to-amber-200';
    return 'from-green-100 to-green-200';
  }

  private applyFeedSeo(activeLocale: I18nLocale): void {
    const path = '/content';
    this.pageSeo.applyStaticPageSeo({
      documentTitle: this.transloco.translate('content.feedTitle'),
      description: this.transloco.translate('content.feedSubtitle'),
      canonicalUrl: buildPublicPathUrl(this.publicOrigin, path, activeLocale),
      hreflangAlternates: buildPathHreflangAlternates(this.publicOrigin, path),
    });
  }
}
