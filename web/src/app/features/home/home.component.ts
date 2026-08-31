import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import type { ContentListItem, ContentType } from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import { combineLatest, distinctUntilChanged, map, startWith, switchMap, tap } from 'rxjs';

import { ContentApiService } from '../../api/content-api.service';
import { recoverLoadError } from '../content/load-stream';
import { ContentCoverPictureComponent } from '../content/content-cover-picture.component';
import { LangQueryParamsPipe } from '../../i18n/lang-query-params.pipe';
import { buildPathHreflangAlternates, buildPublicPathUrl } from '../../seo/build-public-path-seo';
import { localeFromLangQuery } from '../../seo/locale-from-query';
import { PageSeoService } from '../../seo/page-seo.service';
import { KNOWHUB_PUBLIC_ORIGIN } from '../../seo/public-origin';

/** How many "New this week" cards the hero band shows — the content list API has no
 * `limit` param, so this trims the default page to the mockup's 3-card grid. */
const NEW_THIS_WEEK_COUNT = 3;

@Component({
  selector: 'app-home',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, RouterLink, LangQueryParamsPipe, DatePipe, ContentCoverPictureComponent],
  template: `
    <section
      class="rounded-card border border-border bg-gradient-to-b from-subtle to-surface px-6 py-16 text-center sm:px-16"
    >
      <span
        class="inline-flex items-center rounded-full bg-accent-subtle px-3 py-1 text-[13px] font-medium text-accent-hover"
      >
        {{ 'home.heroBadge' | transloco }}
      </span>
      <h1
        class="mx-auto mt-5 max-w-2xl text-3xl font-semibold tracking-tight text-ink sm:text-[44px] sm:leading-[1.15]"
      >
        {{ 'home.heroTitle' | transloco }}
      </h1>
      <p class="mx-auto mt-5 max-w-xl text-base leading-relaxed text-muted">
        {{ 'home.heroSubtitle' | transloco }}
      </p>
      <div class="mt-8 flex flex-wrap items-center justify-center gap-3">
        <a
          routerLink="/content"
          [queryParams]="null | langQueryParams"
          class="inline-flex h-11 items-center rounded-control bg-accent px-6 text-[15px] font-medium text-white hover:bg-accent-hover"
        >
          {{ 'home.ctaPrimary' | transloco }}
        </a>
        <a
          routerLink="/library"
          [queryParams]="null | langQueryParams"
          class="inline-flex h-11 items-center rounded-control border border-border bg-surface px-6 text-[15px] font-medium text-ink shadow-card hover:border-accent"
        >
          {{ 'home.ctaSecondary' | transloco }}
        </a>
      </div>
    </section>

    @if (!latestLoading() && latestItems().length > 0) {
      <section class="mt-14">
        <div class="flex items-center justify-between">
          <h2 class="text-xl font-semibold tracking-tight text-ink">
            {{ 'home.newSectionTitle' | transloco }}
          </h2>
          <a
            routerLink="/content"
            [queryParams]="null | langQueryParams"
            class="text-sm font-medium text-accent hover:text-accent-hover"
          >
            {{ 'home.allContentLink' | transloco }} →
          </a>
        </div>
        <div class="mt-5 grid grid-cols-1 gap-6 sm:grid-cols-3">
          @for (row of latestItems(); track row.id) {
            <a
              [routerLink]="['/content', row.slug]"
              [queryParams]="null | langQueryParams"
              class="flex flex-col overflow-hidden rounded-card border border-border bg-surface shadow-card"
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
              <div class="flex flex-col gap-2 p-4">
                <span class="text-[11px] font-semibold tracking-wider text-faint uppercase">
                  {{ typeLabelKey(row.type) | transloco }}
                </span>
                <h3 class="text-[15px] leading-snug font-semibold text-ink">{{ row.title }}</h3>
                @if (row.publishedAt) {
                  <p class="text-[13px] text-muted">{{ row.publishedAt | date: 'MMM d' }}</p>
                }
              </div>
            </a>
          }
        </div>
      </section>
    }

    <section class="mt-14">
      <h2 class="sr-only">{{ 'home.howItWorksTitle' | transloco }}</h2>
      <div
        class="grid grid-cols-1 gap-6 rounded-card border border-border bg-surface p-6 sm:grid-cols-3"
      >
        <div class="flex items-start gap-3.5">
          <span
            class="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[9px] bg-accent-subtle"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 18 18"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              class="text-accent"
              aria-hidden="true"
            >
              <path d="M3.5 9.5 L7 13 L14.5 4.5"></path>
            </svg>
          </span>
          <div class="flex flex-col gap-0.5">
            <span class="text-sm font-semibold text-ink">{{
              'home.hiwTestsTitle' | transloco
            }}</span>
            <span class="text-[13px] leading-relaxed text-muted">{{
              'home.hiwTestsBody' | transloco
            }}</span>
          </div>
        </div>
        <div class="flex items-start gap-3.5">
          <span
            class="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[9px] bg-accent-subtle"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 18 18"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              class="text-accent"
              aria-hidden="true"
            >
              <circle cx="9" cy="7" r="4"></circle>
              <path d="M6.5 10.5 L5.5 15.5 L9 13.5 L12.5 15.5 L11.5 10.5"></path>
            </svg>
          </span>
          <div class="flex flex-col gap-0.5">
            <span class="text-sm font-semibold text-ink">{{
              'home.hiwPointsTitle' | transloco
            }}</span>
            <span class="text-[13px] leading-relaxed text-muted">{{
              'home.hiwPointsBody' | transloco
            }}</span>
          </div>
        </div>
        <div class="flex items-start gap-3.5">
          <span
            class="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[9px] bg-accent-subtle"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 18 18"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              class="text-accent"
              aria-hidden="true"
            >
              <rect x="2.5" y="4" width="13" height="10" rx="1.5"></rect>
              <path d="M5.5 7.5 H9"></path>
              <path d="M5.5 10 H12.5"></path>
            </svg>
          </span>
          <div class="flex flex-col gap-0.5">
            <span class="text-sm font-semibold text-ink">{{
              'home.hiwCertsTitle' | transloco
            }}</span>
            <span class="text-[13px] leading-relaxed text-muted">{{
              'home.hiwCertsBody' | transloco
            }}</span>
          </div>
        </div>
      </div>
    </section>
  `,
})
export class HomeComponent {
  private readonly transloco = inject(TranslocoService);
  private readonly route = inject(ActivatedRoute);
  private readonly pageSeo = inject(PageSeoService);
  private readonly publicOrigin = inject(KNOWHUB_PUBLIC_ORIGIN);
  private readonly destroyRef = inject(DestroyRef);
  private readonly api = inject(ContentApiService);

  readonly latestLoading = signal(true);
  readonly latestItems = signal<ContentListItem[]>([]);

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
        tap(([uiLocale, langQuery]) => {
          if (langQuery && langQuery !== this.transloco.getActiveLang()) {
            this.transloco.setActiveLang(langQuery);
          }
          const activeLocale = langQuery ?? uiLocale;
          const path = '/';
          this.pageSeo.applyStaticPageSeo({
            documentTitle: this.transloco.translate('common.appName'),
            description: null,
            canonicalUrl: buildPublicPathUrl(this.publicOrigin, path, activeLocale),
            hreflangAlternates: buildPathHreflangAlternates(this.publicOrigin, path),
          });
          this.latestLoading.set(true);
        }),
        switchMap(([uiLocale, langQuery]) => {
          const requestLocale = langQuery ?? uiLocale;
          return recoverLoadError(this.api.list({}, requestLocale), () => {
            this.latestItems.set([]);
          });
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((response) => {
        this.latestItems.set(response ? response.data.slice(0, NEW_THIS_WEEK_COUNT) : []);
        this.latestLoading.set(false);
      });
  }

  typeLabelKey(type: ContentType): string {
    if (type === 'video') return 'content.typeVideo';
    if (type === 'photo_gallery') return 'content.typeGallery';
    return 'content.typePost';
  }

  placeholderClass(type: ContentType): string {
    if (type === 'video') return 'from-indigo-100 to-indigo-200';
    if (type === 'photo_gallery') return 'from-amber-100 to-amber-200';
    return 'from-green-100 to-green-200';
  }
}
