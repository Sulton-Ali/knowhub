import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import {
  MODERATION_TARGET_TYPES,
  type ModerationQueueItem,
  type ModerationTargetType,
} from '@knowhub/contracts';

import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import { PageHeaderComponent } from '../shared/page-header/page-header.component';
import { ModerationApiService } from './moderation-api.service';
import { ModerationQueueStore } from './moderation-queue-store.service';
import { targetTypeChipClass } from './target-type-chip.util';

const TAB_BASE = 'cursor-pointer rounded-[7px] px-[14px] py-[5px] text-[13px] font-medium';
const TAB_ACTIVE =
  'bg-[var(--kh-color-surface)] text-[var(--kh-color-ink)] shadow-[var(--kh-shadow-sm)]';
const TAB_INACTIVE = 'text-[var(--kh-color-text-2)] hover:text-[var(--kh-color-ink)]';

/**
 * `GET /moderation/queue` — unified across content, library items, tests and paths
 * (docs/05-API.md § Moderation (admin panel)). Optional `targetType` filter, cursor
 * "load more" pagination (matches `web`'s `SearchComponent` pattern), submitted-at
 * ordering exactly as the API serves it (no client-side re-sort).
 *
 * Restyled to Phase 7.5's design system (`Main.dc.html`) — segmented filter tabs, a
 * card-wrapped table with per-type tint chips, and a "Showing N · oldest first"
 * footnote. The footnote deliberately does NOT claim "of Y pending items" the way the
 * mockup's static copy does: `GET /moderation/queue`'s cursor-pagination `meta` carries
 * only `hasMore`/`nextCursor` (`cursorPaginationMetaSchema`), no total count, and adding
 * one would mean a new/expensive query — out of a restyle task's scope. `N` is simply how
 * many rows are loaded into `items()` so far.
 */
@Component({
  selector: 'app-moderation-queue',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink, TranslocoPipe, PageHeaderComponent],
  template: `
    <kh-page-header
      [heading]="'moderation.title' | transloco"
      [subtitle]="'moderation.subtitle' | transloco"
    >
      <div
        khActions
        class="flex flex-wrap gap-1 rounded-[9px] bg-[var(--kh-color-subtle)] p-[3px]"
        role="tablist"
        aria-label="target type filter"
      >
        <button
          type="button"
          role="tab"
          [attr.aria-selected]="targetTypeFilter() === ''"
          [class]="tabClass('')"
          (click)="onFilterChange('')"
        >
          {{ 'moderation.filterAll' | transloco }}
        </button>
        @for (type of targetTypes; track type) {
          <button
            type="button"
            role="tab"
            [attr.aria-selected]="targetTypeFilter() === type"
            [class]="tabClass(type)"
            (click)="onFilterChange(type)"
          >
            {{ 'moderation.targetType.' + type | transloco }}
          </button>
        }
      </div>
    </kh-page-header>

    @if (loading()) {
      <div class="flex justify-center py-16">
        <div
          class="h-8 w-8 animate-spin rounded-full border-2 border-[var(--kh-color-border)] border-t-[var(--kh-color-accent)]"
          role="status"
        ></div>
      </div>
    } @else if (errorKey()) {
      <p
        class="rounded-[var(--kh-radius-control)] border border-[var(--kh-status-rejected-border)] bg-[var(--kh-status-rejected-bg)] px-3 py-2 text-[var(--kh-text-sm)] text-[var(--kh-status-rejected-text)]"
        role="alert"
      >
        {{ errorKey()! | transloco }}
      </p>
    } @else if (items().length === 0) {
      <p class="text-[var(--kh-text-sm)] text-[var(--kh-color-text-2)]">
        {{ 'moderation.empty' | transloco }}
      </p>
    } @else {
      <div
        class="overflow-hidden rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] shadow-[var(--kh-shadow-sm)]"
      >
        <div class="overflow-x-auto" data-table-scroll>
          <div class="min-w-[700px]">
            <div
              class="grid grid-cols-[minmax(0,3fr)_1.2fr_1.6fr_1.3fr_0.8fr_0.9fr] gap-2 border-b border-[var(--kh-color-border)] bg-[var(--kh-color-page)] px-5 py-[10px] text-[12px] font-medium tracking-[0.04em] text-[var(--kh-color-text-2)] uppercase"
            >
              <div>{{ 'moderation.columnTitle' | transloco }}</div>
              <div>{{ 'moderation.columnTargetType' | transloco }}</div>
              <div>{{ 'moderation.columnAuthor' | transloco }}</div>
              <div>{{ 'moderation.columnSubmitted' | transloco }}</div>
              <div>{{ 'moderation.columnRevision' | transloco }}</div>
              <div></div>
            </div>

            @for (row of items(); track row.targetId) {
              <div
                class="grid grid-cols-[minmax(0,3fr)_1.2fr_1.6fr_1.3fr_0.8fr_0.9fr] items-center gap-2 border-b border-[var(--kh-color-subtle)] px-5 py-[13px] text-[14px]"
                [attr.data-target-id]="row.targetId"
              >
                <div class="truncate font-medium">{{ row.title }}</div>
                <div>
                  <span [class]="typeChipClass(row.targetType)">
                    {{ 'moderation.targetType.' + row.targetType | transloco }}
                  </span>
                </div>
                <div class="text-[var(--kh-color-text-2)]">{{ row.authorId }}</div>
                <div
                  class="text-[13px] text-[var(--kh-color-text-2)]"
                  style="font-family: var(--kh-font-mono)"
                >
                  {{ row.submittedAt | date: 'MMM d, HH:mm' }}
                </div>
                <div
                  class="text-[13px] text-[var(--kh-color-text-2)]"
                  style="font-family: var(--kh-font-mono)"
                >
                  {{ row.revisionNo !== null ? 'v' + row.revisionNo : '—' }}
                </div>
                <div class="text-right">
                  <a
                    [routerLink]="['/moderation', row.targetType, row.targetId]"
                    class="text-[13px] font-medium text-[var(--kh-color-accent)] hover:text-[var(--kh-color-accent-hover)]"
                  >
                    {{ 'moderation.viewLink' | transloco }}
                  </a>
                </div>
              </div>
            }
          </div>
        </div>

        @if (hasMore()) {
          <div class="flex justify-center border-t border-[var(--kh-color-subtle)] p-3">
            <button
              type="button"
              class="h-8 cursor-pointer rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] px-[14px] text-[13px] font-medium text-[var(--kh-color-text-2)] disabled:cursor-not-allowed disabled:opacity-60"
              [disabled]="loadingMore()"
              (click)="loadMore()"
            >
              {{ 'moderation.loadMore' | transloco }}
            </button>
          </div>
        }
      </div>

      <p class="mt-3 text-[12px] text-[var(--kh-color-text-3)]">
        {{ 'moderation.footnote' | transloco: { count: items().length } }}
      </p>
    }
  `,
})
export class ModerationQueueComponent {
  private readonly api = inject(ModerationApiService);
  private readonly store = inject(ModerationQueueStore);
  private readonly destroyRef = inject(DestroyRef);

  readonly targetTypes = MODERATION_TARGET_TYPES;

  readonly items = signal<ModerationQueueItem[]>([]);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly errorKey = signal<string | null>(null);
  readonly targetTypeFilter = signal<ModerationTargetType | ''>('');
  readonly hasMore = signal(false);
  private nextCursor: string | undefined;

  constructor() {
    this.fetchFirstPage();
  }

  protected tabClass(type: ModerationTargetType | ''): string {
    return `${TAB_BASE} ${this.targetTypeFilter() === type ? TAB_ACTIVE : TAB_INACTIVE}`;
  }

  protected typeChipClass(type: ModerationTargetType): string {
    return targetTypeChipClass(type);
  }

  onFilterChange(value: ModerationTargetType | ''): void {
    this.targetTypeFilter.set(value);
    this.fetchFirstPage();
  }

  loadMore(): void {
    const cursor = this.nextCursor;
    if (!cursor || this.loadingMore() || this.loading()) {
      return;
    }
    this.loadingMore.set(true);
    this.errorKey.set(null);
    const filter = this.targetTypeFilter();
    this.api
      .getQueue({ targetType: filter || undefined, cursor })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.store.put(page.data);
          this.items.update((prev) => [...prev, ...page.data]);
          this.hasMore.set(page.meta.hasMore);
          this.nextCursor = page.meta.nextCursor;
          this.loadingMore.set(false);
        },
        error: (error: unknown) => {
          this.errorKey.set(`errors.${knowhubApiErrorCode(error)}`);
          this.loadingMore.set(false);
        },
      });
  }

  private fetchFirstPage(): void {
    this.loading.set(true);
    this.errorKey.set(null);
    this.items.set([]);
    this.nextCursor = undefined;
    this.hasMore.set(false);
    const filter = this.targetTypeFilter();
    this.api
      .getQueue({ targetType: filter || undefined })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.store.put(page.data);
          this.items.set(page.data);
          this.hasMore.set(page.meta.hasMore);
          this.nextCursor = page.meta.nextCursor;
          this.loading.set(false);
        },
        error: (error: unknown) => {
          this.errorKey.set(`errors.${knowhubApiErrorCode(error)}`);
          this.loading.set(false);
        },
      });
  }
}
