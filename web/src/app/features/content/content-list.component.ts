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
import { RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import type { ContentListItem } from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import { distinctUntilChanged, map, startWith, switchMap, tap } from 'rxjs';

import { ContentApiService } from '../../api/content-api.service';
import { knowhubApiErrorCode } from '../../api/knowhub-api-error';
import { TranslationFallbackBannerComponent } from './translation-fallback-banner.component';

@Component({
  selector: 'app-content-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, DatePipe, TranslationFallbackBannerComponent],
  template: `
    <header class="mb-8 space-y-2">
      <h1 class="text-3xl font-semibold tracking-tight">{{ 'content.feedTitle' | transloco }}</h1>
      <p class="text-slate-600">{{ 'content.feedSubtitle' | transloco }}</p>
    </header>

    @if (loading()) {
      <p class="text-slate-600">{{ 'content.loading' | transloco }}</p>
    } @else if (errorCode()) {
      <p class="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
        {{ errorMessageKey() | transloco }}
      </p>
    } @else if (items().length === 0) {
      <p class="text-slate-600">{{ 'content.feedEmpty' | transloco }}</p>
    } @else {
      <ul class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
        @for (row of items(); track row.id) {
          <li class="px-4 py-5">
            @if (row.translationFallback) {
              <app-translation-fallback-banner [translationFallback]="true" />
            }
            <a [routerLink]="['/content', row.slug]" class="group block space-y-1">
              <h2 class="text-lg font-semibold text-slate-900 group-hover:underline">
                {{ row.title }}
              </h2>
              @if (row.summary) {
                <p class="line-clamp-2 text-sm text-slate-600">{{ row.summary }}</p>
              }
              @if (row.publishedAt) {
                <p class="text-xs text-slate-500">{{ row.publishedAt | date: 'mediumDate' }}</p>
              }
            </a>
          </li>
        }
      </ul>
    }
  `,
})
export class ContentListComponent {
  private readonly api = inject(ContentApiService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);

  readonly loading = signal(true);
  readonly errorCode = signal<string | null>(null);
  readonly items = signal<ContentListItem[]>([]);

  readonly errorMessageKey = computed(() => {
    const code = this.errorCode();
    return code ? `errors.${code}` : 'errors.INTERNAL_ERROR';
  });

  constructor() {
    this.transloco.langChanges$
      .pipe(
        startWith(this.transloco.getActiveLang()),
        map((lang) => lang as I18nLocale),
        distinctUntilChanged(),
        tap(() => {
          this.loading.set(true);
          this.errorCode.set(null);
        }),
        switchMap((locale) => this.api.list({}, locale)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (response) => {
          this.items.set(response.data);
          this.loading.set(false);
        },
        error: (err) => {
          this.items.set([]);
          this.errorCode.set(knowhubApiErrorCode(err));
          this.loading.set(false);
        },
      });
  }
}
