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
import { DomSanitizer } from '@angular/platform-browser';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import type { ContentDetailResponse } from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import { combineLatest, distinctUntilChanged, map, of, startWith, switchMap, tap } from 'rxjs';

import { ContentApiService } from '../../api/content-api.service';
import { LangQueryParamsPipe } from '../../i18n/lang-query-params.pipe';
import { buildContentDetailPageSeo } from '../../seo/build-content-page-seo';
import { localeFromLangQuery } from '../../seo/locale-from-query';
import { PageSeoService } from '../../seo/page-seo.service';
import { KNOWHUB_PUBLIC_ORIGIN } from '../../seo/public-origin';
import { ContentCoverPictureComponent } from './content-cover-picture.component';
import { ContentGalleryComponent } from './content-gallery.component';
import { TranslationFallbackBannerComponent } from './translation-fallback-banner.component';
import { buildPrivacyVideoEmbedUrl } from './video-embed-url';
import { recoverLoadError } from './load-stream';
import { ReportButtonComponent } from '../reports/report-button.component';

@Component({
  selector: 'app-content-reader',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    DatePipe,
    TranslationFallbackBannerComponent,
    LangQueryParamsPipe,
    ContentCoverPictureComponent,
    ContentGalleryComponent,
    ReportButtonComponent,
  ],
  template: `
    <div class="mx-auto flex max-w-[45rem] flex-col gap-6">
      <nav>
        <a
          routerLink="/content"
          [queryParams]="null | langQueryParams"
          class="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-accent hover:text-accent-hover"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M10 3 L5 8 L10 13" stroke="currentColor" stroke-width="1.5" />
          </svg>
          {{ 'content.backToFeed' | transloco }}
        </a>
      </nav>

      @if (loading()) {
        <p class="text-muted">{{ 'content.loading' | transloco }}</p>
      } @else if (errorCode()) {
        <p class="rounded-card border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          {{ errorMessageKey() | transloco }}
        </p>
      } @else if (item()) {
        <article class="flex flex-col gap-6">
          <!-- The shared banner keeps its own mb-6 for block-flow consumers (list rows,
               teacher profile); this flex/gap-6 layout already spaces it, so neutralize
               the banner's own margin here rather than touching the shared component. -->
          <div class="[&_p]:mb-0">
            <app-translation-fallback-banner [translationFallback]="item()!.translationFallback" />
          </div>

          <header class="flex flex-col gap-3.5">
            <p class="text-[11px] font-semibold uppercase tracking-wide text-accent">
              {{ typeLabelKey() | transloco }}
            </p>
            <h1 class="text-4xl font-semibold tracking-tight text-ink">{{ item()!.title }}</h1>
            @if (item()!.summary) {
              <p class="text-base leading-relaxed text-muted">{{ item()!.summary }}</p>
            }
            <div class="flex items-center justify-between gap-4 border-y border-subtle py-3.5">
              <p class="text-xs text-faint">
                @if (item()!.publishedAt) {
                  {{ 'content.publishedOn' | transloco }}
                  {{ item()!.publishedAt | date: 'mediumDate' }}
                  ·
                }
                <a
                  [routerLink]="['/teachers', item()!.authorId]"
                  [queryParams]="null | langQueryParams"
                  class="font-medium text-muted hover:text-ink"
                >
                  {{ 'content.authorLink' | transloco }}
                </a>
              </p>
              <app-report-button [targetType]="'content'" [targetId]="item()!.id" />
            </div>
          </header>

          @if (item()!.cover) {
            <div class="aspect-[2/1] max-h-96 w-full shadow-card">
              <app-content-cover-picture [cover]="item()!.cover!" [alt]="item()!.title" />
            </div>
          }

          @if (item()!.type === 'video' && safeVideoEmbedUrl()) {
            <div class="aspect-video overflow-hidden rounded-card bg-black shadow-card">
              <!-- Privacy-enhanced embed; tracking minimized until user interacts with the player -->
              <iframe
                class="h-full w-full border-0"
                [src]="safeVideoEmbedUrl()"
                [title]="item()!.title"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowfullscreen
                loading="lazy"
                referrerpolicy="strict-origin-when-cross-origin"
              ></iframe>
            </div>
          }

          @if (item()!.gallery.length > 0) {
            <app-content-gallery [images]="item()!.gallery" [locale]="item()!.locale" />
          } @else if (item()!.type === 'photo_gallery') {
            <div
              class="flex flex-col items-center justify-center rounded-card border border-dashed border-border bg-page px-6 py-16 text-center"
            >
              <p class="text-sm font-medium text-ink">
                {{ 'content.galleryPlaceholderTitle' | transloco }}
              </p>
              <p class="mt-2 max-w-md text-sm text-muted">
                {{ 'content.galleryPlaceholderBody' | transloco }}
              </p>
            </div>
          }

          @if (item()!.type === 'post' || item()!.bodyHtml) {
            <!-- bodyHtml is server-rendered from validated ProseMirror; API-owned trusted HTML -->
            <div
              class="flex flex-col gap-4 text-base leading-[1.75] text-[#344054] [&_a]:text-accent [&_a]:underline [&_h2]:mt-2 [&_h2]:text-[22px] [&_h2]:font-semibold [&_h2]:tracking-tight [&_h2]:text-ink [&_h3]:mt-2 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:text-ink [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5"
              [innerHTML]="trustedBodyHtml()"
            ></div>
          }
        </article>
      }
    </div>
  `,
})
export class ContentReaderComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(ContentApiService);
  private readonly transloco = inject(TranslocoService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly destroyRef = inject(DestroyRef);
  private readonly pageSeo = inject(PageSeoService);
  private readonly publicOrigin = inject(KNOWHUB_PUBLIC_ORIGIN);

  readonly loading = signal(true);
  readonly errorCode = signal<string | null>(null);
  readonly item = signal<ContentDetailResponse | null>(null);

  readonly errorMessageKey = computed(() => {
    const code = this.errorCode();
    return code ? `errors.${code}` : 'errors.INTERNAL_ERROR';
  });

  readonly typeLabelKey = computed(() => {
    const type = this.item()?.type;
    if (type === 'video') return 'content.typeVideo';
    if (type === 'photo_gallery') return 'content.typeGallery';
    return 'content.typePost';
  });

  readonly safeVideoEmbedUrl = computed(() => {
    const current = this.item();
    if (!current || current.type !== 'video') {
      return null;
    }
    const url = buildPrivacyVideoEmbedUrl(current.videoProvider, current.videoId);
    return url ? this.sanitizer.bypassSecurityTrustResourceUrl(url) : null;
  });

  readonly trustedBodyHtml = computed(() => {
    const html = this.item()?.bodyHtml;
    if (!html) {
      return null;
    }
    return this.sanitizer.bypassSecurityTrustHtml(html);
  });

  constructor() {
    const slug$ = this.route.paramMap.pipe(
      map((params) => params.get('slug') ?? ''),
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

    combineLatest([slug$, locale$, langQuery$])
      .pipe(
        tap(() => {
          this.loading.set(true);
          this.errorCode.set(null);
        }),
        switchMap(([slug, uiLocale, langQuery]) => {
          const requestLocale = langQuery ?? uiLocale;
          if (langQuery && langQuery !== this.transloco.getActiveLang()) {
            this.transloco.setActiveLang(langQuery);
          }
          if (!slug) {
            this.loading.set(false);
            this.errorCode.set('NOT_FOUND');
            this.item.set(null);
            return of(null);
          }
          return recoverLoadError(this.api.getBySlug(slug, requestLocale), (code) => {
            this.item.set(null);
            this.errorCode.set(code);
          }).pipe(map((detail) => (detail ? { detail, requestLocale } : null)));
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((result) => {
        if (result) {
          this.item.set(result.detail);
          this.errorCode.set(null);
          this.pageSeo.applyContentPageSeo(
            buildContentDetailPageSeo(result.detail, this.publicOrigin, result.requestLocale),
          );
        }
        this.loading.set(false);
      });
  }
}
