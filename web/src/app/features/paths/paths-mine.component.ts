import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import type { PathMineItem } from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import { firstValueFrom } from 'rxjs';

import { knowhubApiErrorCode } from '../../api/knowhub-api-error';
import { PathsAuthoringApiService } from '../../api/paths-authoring-api.service';

function primaryTitle(row: PathMineItem, activeLocale: I18nLocale): string {
  const active = row.translations.find((tr) => tr.locale === activeLocale);
  return active?.title ?? row.translations[0]?.title ?? row.id;
}

/**
 * `/author/paths` — `docs/05-API.md` § Learning paths, `GET /paths/mine` (P7-T21b). Teacher-
 * guarded like every other `author/**` route (`teacherSessionGuard`, `app.routes.ts`),
 * client-rendered like `LibraryMineComponent`/`ContentMineComponent` — `req.knowHubUserId`-
 * scoped state, never a shell worth prerendering (`app.routes.server.ts`'s `author/**`
 * entry already covers it).
 *
 * Rejection rendering mirrors `LibraryMineComponent`'s exactly (decision label + reason +
 * date, `data-testid`s minus the `library-mine-` prefix), the row-level counterpart to
 * `PathBuilderEditComponent#rejectionBanner`.
 */
@Component({
  selector: 'app-paths-mine',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, DatePipe],
  template: `
    <header class="mb-8 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 class="text-3xl font-semibold">{{ 'pathBuilder.mine.title' | transloco }}</h1>
        <p class="text-slate-600">{{ 'pathBuilder.mine.subtitle' | transloco }}</p>
      </div>
      <a
        routerLink="/author/paths/new"
        class="rounded bg-slate-900 px-4 py-2 text-sm text-white hover:bg-slate-800"
      >
        {{ 'pathBuilder.mine.newPath' | transloco }}
      </a>
    </header>

    @if (loading()) {
      <p class="text-slate-600">{{ 'content.loading' | transloco }}</p>
    } @else if (errorCode()) {
      <p
        class="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
        data-testid="path-builder-mine-error"
      >
        {{ 'errors.' + errorCode() | transloco }}
      </p>
    } @else if (items().length === 0) {
      <p class="text-slate-600" data-testid="path-builder-mine-empty">
        {{ 'pathBuilder.mine.empty' | transloco }}
      </p>
    } @else {
      <ul class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
        @for (row of items(); track row.id) {
          <li class="px-4 py-4" data-testid="path-builder-mine-row">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p class="font-medium text-slate-900">{{ titleOf(row) }}</p>
                <p class="text-xs text-slate-500" data-testid="path-builder-mine-status">
                  {{ 'pathBuilder.status.' + row.status | transloco }}
                </p>
              </div>
              @if (row.status === 'draft' || row.status === 'rejected') {
                <a
                  [routerLink]="['/author/paths', row.id, 'edit']"
                  class="text-sm font-medium text-slate-900 hover:underline"
                >
                  {{ 'pathBuilder.mine.editLink' | transloco }}
                </a>
              }
            </div>
            @if (row.status === 'rejected' && row.latestReview) {
              <div
                class="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
                data-testid="path-builder-mine-rejection-banner"
              >
                <p class="font-semibold" data-testid="path-builder-mine-rejection-decision">
                  {{ 'pathBuilder.latestReview.decision.' + row.latestReview.decision | transloco }}
                </p>
                @if (row.latestReview.reason) {
                  <p class="mt-1" data-testid="path-builder-mine-rejection-reason">
                    {{ row.latestReview.reason }}
                  </p>
                }
                <p class="mt-1 text-xs text-red-700" data-testid="path-builder-mine-rejection-date">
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
            data-testid="path-builder-mine-load-more"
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
export class PathsMineComponent {
  private readonly api = inject(PathsAuthoringApiService);
  private readonly transloco = inject(TranslocoService);

  readonly items = signal<PathMineItem[]>([]);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly errorCode = signal<string | null>(null);
  readonly hasMore = signal(false);
  private nextCursor: string | undefined;
  private readonly locale: I18nLocale;

  constructor() {
    this.locale = this.transloco.getActiveLang() as I18nLocale;
    firstValueFrom(this.api.listMine({}))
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

  titleOf(row: PathMineItem): string {
    return primaryTitle(row, this.locale);
  }

  async loadMore(): Promise<void> {
    const cursor = this.nextCursor;
    if (cursor === undefined || this.loadingMore() || this.loading()) {
      return;
    }
    this.loadingMore.set(true);
    try {
      const page = await firstValueFrom(this.api.listMine({ cursor }));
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
