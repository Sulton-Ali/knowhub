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

/** Status chip tint — exact hex from `DesignSystem.dc.html` § Status, mirrored per-page
 * (no shared web util exists across `author/**` feature directories yet — see task report). */
const CHIP_BASE =
  'inline-flex w-fit items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium';

interface StatusChip {
  pill: string;
  dot: string | null;
}

const STATUS_CHIP: Record<PathMineItem['status'], StatusChip> = {
  draft: { pill: `${CHIP_BASE} border-[#e4e7ec] bg-[#f1f3f6] text-[#475467]`, dot: '#98a2b3' },
  in_review: { pill: `${CHIP_BASE} border-[#fedf89] bg-[#fffaeb] text-[#b54708]`, dot: '#f79009' },
  published: { pill: `${CHIP_BASE} border-[#abefc6] bg-[#ecfdf3] text-[#067647]`, dot: '#17b26a' },
  rejected: { pill: `${CHIP_BASE} border-[#fecdca] bg-[#fef3f2] text-[#b42318]`, dot: '#f04438' },
  archived: { pill: `${CHIP_BASE} border-[#e4e7ec] bg-[#f1f3f6] text-[#475467]`, dot: null },
};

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
    <div class="mx-auto flex max-w-4xl flex-col gap-6">
      <header class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-col gap-1">
          <h1 class="text-2xl font-semibold tracking-tight text-ink">
            {{ 'pathBuilder.mine.title' | transloco }}
          </h1>
          <p class="text-[13px] text-muted">{{ 'pathBuilder.mine.subtitle' | transloco }}</p>
        </div>
        <a
          routerLink="/author/paths/new"
          class="inline-flex h-9 items-center rounded-control bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover"
        >
          {{ 'pathBuilder.mine.newPath' | transloco }}
        </a>
      </header>

      @if (loading()) {
        <p class="text-sm text-muted">{{ 'content.loading' | transloco }}</p>
      } @else if (errorCode()) {
        <p
          class="rounded-card border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
          data-testid="path-builder-mine-error"
        >
          {{ 'errors.' + errorCode() | transloco }}
        </p>
      } @else if (items().length === 0) {
        <div
          class="flex flex-col items-center gap-3 rounded-card border border-border bg-surface px-6 py-16 text-center shadow-card"
          data-testid="path-builder-mine-empty"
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
              <circle cx="6" cy="6" r="2" />
              <circle cx="6" cy="14" r="2" />
              <circle cx="14" cy="10" r="2" />
              <path d="M6 8v4M8 6h4a2 2 0 0 1 2 2" />
            </svg>
          </div>
          <p class="text-sm font-semibold text-ink">{{ 'pathBuilder.mine.empty' | transloco }}</p>
          <p class="text-[13px] text-muted">{{ 'pathBuilder.mine.emptyHint' | transloco }}</p>
        </div>
      } @else {
        <div class="overflow-hidden rounded-card border border-border bg-surface shadow-card">
          <div
            class="grid grid-cols-[2fr_1fr_auto] items-center gap-3 border-b border-border bg-page px-4 py-2.5 text-[12px] font-medium tracking-wide text-muted uppercase"
          >
            <div>{{ 'pathBuilder.mine.columns.title' | transloco }}</div>
            <div>{{ 'pathBuilder.mine.columns.status' | transloco }}</div>
            <div></div>
          </div>
          <ul class="divide-y divide-border">
            @for (row of items(); track row.id) {
              <li class="px-4 py-3.5" data-testid="path-builder-mine-row">
                <div class="grid grid-cols-[2fr_1fr_auto] items-center gap-3">
                  <p class="truncate text-sm font-medium text-ink">{{ titleOf(row) }}</p>
                  <span
                    [class]="STATUS_CHIP[row.status].pill"
                    data-testid="path-builder-mine-status"
                  >
                    @if (STATUS_CHIP[row.status].dot) {
                      <span
                        class="h-1.5 w-1.5 rounded-full"
                        [style.backgroundColor]="STATUS_CHIP[row.status].dot"
                      ></span>
                    }
                    {{ 'pathBuilder.status.' + row.status | transloco }}
                  </span>
                  <div class="text-right">
                    @if (row.status === 'draft' || row.status === 'rejected') {
                      <a
                        [routerLink]="['/author/paths', row.id, 'edit']"
                        class="text-sm font-medium text-accent hover:text-accent-hover"
                      >
                        {{ 'pathBuilder.mine.editLink' | transloco }}
                      </a>
                    }
                  </div>
                </div>
                @if (row.status === 'rejected' && row.latestReview) {
                  <div
                    class="mt-2 rounded-card border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
                    data-testid="path-builder-mine-rejection-banner"
                  >
                    <p class="font-semibold" data-testid="path-builder-mine-rejection-decision">
                      {{
                        'pathBuilder.latestReview.decision.' + row.latestReview.decision | transloco
                      }}
                    </p>
                    @if (row.latestReview.reason) {
                      <p class="mt-1" data-testid="path-builder-mine-rejection-reason">
                        {{ row.latestReview.reason }}
                      </p>
                    }
                    <p
                      class="mt-1 text-xs text-red-700"
                      data-testid="path-builder-mine-rejection-date"
                    >
                      {{ row.latestReview.createdAt | date: 'mediumDate' }}
                    </p>
                  </div>
                }
              </li>
            }
          </ul>
        </div>

        @if (hasMore()) {
          <div class="flex justify-center">
            <button
              type="button"
              class="inline-flex h-9 items-center rounded-control border border-border bg-surface px-4 text-sm font-medium text-ink shadow-card hover:border-accent disabled:opacity-50"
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
    </div>
  `,
})
export class PathsMineComponent {
  private readonly api = inject(PathsAuthoringApiService);
  private readonly transloco = inject(TranslocoService);

  readonly STATUS_CHIP = STATUS_CHIP;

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
