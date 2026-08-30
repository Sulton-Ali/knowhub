import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import type { LibraryMineItem } from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import { firstValueFrom } from 'rxjs';

import { LibraryApiService } from '../../api/library-api.service';
import { knowhubApiErrorCode } from '../../api/knowhub-api-error';

/**
 * `/author/library` (docs/05-API.md § Library — `GET /library/mine`, owner ruling
 * 2026-08-30, P7-T16b). Teacher-guarded like every other `author/**` route
 * (`teacherSessionGuard`, `app.routes.ts`), client-rendered like `content-mine.component.ts`
 * — this is `req.knowHubUserId`-scoped state, never a shell worth prerendering or SSR-ing
 * (`app.routes.server.ts`'s `author/**` entry already covers it).
 *
 * Rejection rendering mirrors `ContentEditorComponent#rejectionBanner` exactly (decision
 * label + reason + date, same `data-testid`s minus the `content-editor-` prefix) — the
 * one difference is cardinality: content's editor is a single item, so it has ONE banner;
 * this is a list, so the banner repeats per rejected row instead of appearing once at the
 * top.
 */
@Component({
  selector: 'app-library-mine',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, DatePipe],
  template: `
    <header class="mb-8 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 class="text-3xl font-semibold">{{ 'library.mine.title' | transloco }}</h1>
        <p class="text-slate-600">{{ 'library.mine.subtitle' | transloco }}</p>
      </div>
      <a routerLink="/library" class="text-sm font-medium text-slate-600 hover:underline">
        {{ 'library.backToList' | transloco }}
      </a>
    </header>

    @if (loading()) {
      <p class="text-slate-600">{{ 'content.loading' | transloco }}</p>
    } @else if (errorCode()) {
      <p
        class="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
        data-testid="library-mine-error"
      >
        {{ 'errors.' + errorCode() | transloco }}
      </p>
    } @else if (items().length === 0) {
      <p class="text-slate-600" data-testid="library-mine-empty">
        {{ 'library.mine.empty' | transloco }}
      </p>
    } @else {
      <ul class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
        @for (row of items(); track row.id) {
          <li class="px-4 py-4" data-testid="library-mine-row">
            <p class="font-medium text-slate-900">{{ row.title }}</p>
            <p class="text-xs text-slate-500" data-testid="library-mine-status">
              {{ 'library.mine.status.' + row.status | transloco }}
            </p>
            @if (row.status === 'rejected' && row.latestReview) {
              <div
                class="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
                data-testid="library-mine-rejection-banner"
              >
                <p class="font-semibold" data-testid="library-mine-rejection-decision">
                  {{
                    'library.mine.latestReview.decision.' + row.latestReview.decision | transloco
                  }}
                </p>
                @if (row.latestReview.reason) {
                  <p class="mt-1" data-testid="library-mine-rejection-reason">
                    {{ row.latestReview.reason }}
                  </p>
                }
                <p class="mt-1 text-xs text-red-700" data-testid="library-mine-rejection-date">
                  {{ row.latestReview.createdAt | date: 'mediumDate' }}
                </p>
              </div>
            }
          </li>
        }
      </ul>

      @if (hasMore()) {
        <div class="mt-6">
          <button
            type="button"
            class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
            data-testid="library-mine-load-more"
            [disabled]="loadingMore()"
            (click)="loadMore()"
          >
            @if (loadingMore()) {
              {{ 'content.loading' | transloco }}
            } @else {
              {{ 'search.loadMore' | transloco }}
            }
          </button>
        </div>
      }
    }
  `,
})
export class LibraryMineComponent {
  private readonly api = inject(LibraryApiService);
  private readonly transloco = inject(TranslocoService);

  readonly items = signal<LibraryMineItem[]>([]);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly errorCode = signal<string | null>(null);
  readonly hasMore = signal(false);
  private nextCursor: string | undefined;
  private readonly locale: I18nLocale;

  constructor() {
    this.locale = this.transloco.getActiveLang() as I18nLocale;
    firstValueFrom(this.api.listMine({ locale: this.locale }))
      .then((page) => {
        this.items.set(page.data);
        this.hasMore.set(page.meta.hasMore);
        this.nextCursor = page.meta.nextCursor;
      })
      .catch((error: unknown) => {
        this.errorCode.set(knowhubApiErrorCode(error));
      })
      .finally(() => {
        this.loading.set(false);
      });
  }

  async loadMore(): Promise<void> {
    const cursor = this.nextCursor;
    if (cursor === undefined || this.loadingMore() || this.loading()) {
      return;
    }
    this.loadingMore.set(true);
    try {
      const page = await firstValueFrom(this.api.listMine({ cursor, locale: this.locale }));
      this.items.update((prev) => [...prev, ...page.data]);
      this.hasMore.set(page.meta.hasMore);
      this.nextCursor = page.meta.nextCursor;
    } catch (error: unknown) {
      this.errorCode.set(knowhubApiErrorCode(error));
    } finally {
      this.loadingMore.set(false);
    }
  }
}
