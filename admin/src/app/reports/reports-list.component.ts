import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import {
  REPORT_STATUSES,
  REPORT_TARGET_TYPES,
  type ModerationTargetType,
  type Report,
  type ReportStatus,
} from '@knowhub/contracts';

import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import { targetTypeChipClass } from '../moderation/target-type-chip.util';
import { PageHeaderComponent } from '../shared/page-header/page-header.component';
import { ReportsApiService } from './reports-api.service';
import { ReportsStore } from './reports-store.service';

/** Segmented-tab pill — same shape as `ModerationQueueComponent`'s (`../moderation`). */
const TAB_BASE = 'cursor-pointer rounded-[7px] px-[14px] py-[5px] text-[13px] font-medium';
const TAB_ACTIVE =
  'bg-[var(--kh-color-surface)] text-[var(--kh-color-ink)] shadow-[var(--kh-shadow-sm)]';
const TAB_INACTIVE = 'text-[var(--kh-color-text-2)] hover:text-[var(--kh-color-ink)]';

const STATUS_CHIP_BASE =
  'inline-flex w-fit items-center rounded-[var(--kh-radius-chip)] border px-2 py-[2px] text-[12px] font-medium';
const STATUS_CHIP_TOKENS: Record<ReportStatus, string> = {
  open: 'border-[var(--kh-status-in-review-border)] bg-[var(--kh-status-in-review-bg)] text-[var(--kh-status-in-review-text)]',
  resolved:
    'border-[var(--kh-status-published-border)] bg-[var(--kh-status-published-bg)] text-[var(--kh-status-published-text)]',
  dismissed:
    'border-[var(--kh-status-draft-border)] bg-[var(--kh-status-draft-bg)] text-[var(--kh-status-draft-text)]',
};

/**
 * `GET /moderation/reports` — optional `status` filter (defaults to `open` so the
 * moderator lands on their queue, not the full history) and `targetType` filter (per
 * `reportsQuerySchema` — `content`/`library_item`/`test`/`path`, same set
 * `ModerationQueueComponent` filters on), cursor "load more" pagination. Mirrors
 * `ModerationQueueComponent` (`../moderation`).
 *
 * Restyled to the design system (Phase 7.5 C5, `docs/06-ROADMAP.md`) — segmented status +
 * target-type tabs, a card-wrapped table (status chip + per-type tint chip via
 * `targetTypeChipClass`) and a real empty state (icon + heading + hint). Angular Material
 * is dropped, same posture as every other C2–C4 restyle. Filtering, cursor pagination and
 * row data are unchanged — this is a pure restyle.
 */
@Component({
  selector: 'app-reports-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink, TranslocoPipe, PageHeaderComponent],
  template: `
    <kh-page-header
      [heading]="'reports.title' | transloco"
      [subtitle]="'reports.subtitle' | transloco"
    />

    <div class="mb-5 flex flex-wrap items-center gap-3">
      <div
        class="flex flex-wrap gap-1 rounded-[9px] bg-[var(--kh-color-subtle)] p-[3px]"
        role="tablist"
        aria-label="status filter"
      >
        <button
          type="button"
          role="tab"
          [attr.aria-selected]="statusFilter() === ''"
          [class]="tabClass(statusFilter() === '')"
          (click)="onFilterChange('')"
        >
          {{ 'reports.filterAll' | transloco }}
        </button>
        @for (status of statuses; track status) {
          <button
            type="button"
            role="tab"
            [attr.aria-selected]="statusFilter() === status"
            [class]="tabClass(statusFilter() === status)"
            (click)="onFilterChange(status)"
          >
            {{ 'reports.status.' + status | transloco }}
          </button>
        }
      </div>

      <div
        class="flex flex-wrap gap-1 rounded-[9px] bg-[var(--kh-color-subtle)] p-[3px]"
        role="tablist"
        aria-label="target type filter"
      >
        <button
          type="button"
          role="tab"
          [attr.aria-selected]="targetTypeFilter() === ''"
          [class]="tabClass(targetTypeFilter() === '')"
          (click)="onTargetTypeFilterChange('')"
        >
          {{ 'moderation.filterAll' | transloco }}
        </button>
        @for (type of targetTypes; track type) {
          <button
            type="button"
            role="tab"
            [attr.aria-selected]="targetTypeFilter() === type"
            [class]="tabClass(targetTypeFilter() === type)"
            (click)="onTargetTypeFilterChange(type)"
          >
            {{ 'moderation.targetType.' + type | transloco }}
          </button>
        }
      </div>
    </div>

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
      <div
        class="flex flex-col items-center gap-3 rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] px-6 py-16 text-center"
      >
        <span
          class="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--kh-color-subtle)] text-[var(--kh-color-text-3)]"
        >
          <svg
            width="22"
            height="22"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            aria-hidden="true"
          >
            <path d="M4.5 2.5 V17.5"></path>
            <path d="M4.5 3.5 H13.5 L11.5 6 L13.5 8.5 H4.5"></path>
          </svg>
        </span>
        <div class="flex flex-col gap-1">
          <p class="text-[var(--kh-text-base)] font-semibold">
            {{ 'reports.empty' | transloco }}
          </p>
          <p class="text-[var(--kh-text-sm)] text-[var(--kh-color-text-2)]">
            {{ 'reports.emptyHint' | transloco }}
          </p>
        </div>
      </div>
    } @else {
      <div
        class="overflow-hidden rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] shadow-[var(--kh-shadow-sm)]"
      >
        <div class="overflow-x-auto" data-table-scroll>
          <div class="min-w-[640px]">
            <div
              class="grid grid-cols-[1fr_2fr_1fr_1.2fr_0.8fr] gap-2 border-b border-[var(--kh-color-border)] bg-[var(--kh-color-page)] px-5 py-[10px] text-[12px] font-medium tracking-[0.04em] text-[var(--kh-color-text-2)] uppercase"
            >
              <div>{{ 'reports.columnTargetType' | transloco }}</div>
              <div>{{ 'reports.columnReason' | transloco }}</div>
              <div>{{ 'reports.columnStatus' | transloco }}</div>
              <div>{{ 'reports.columnFiled' | transloco }}</div>
              <div></div>
            </div>

            @for (row of items(); track row.id) {
              <div
                class="grid grid-cols-[1fr_2fr_1fr_1.2fr_0.8fr] items-center gap-2 border-b border-[var(--kh-color-subtle)] px-5 py-[13px] text-[14px] last:border-b-0"
                [attr.data-report-id]="row.id"
              >
                <div>
                  <span [class]="typeChipClass(row.targetType)">
                    {{ 'moderation.targetType.' + row.targetType | transloco }}
                  </span>
                </div>
                <div class="truncate">{{ row.reason }}</div>
                <div>
                  <span [class]="statusChipClass(row.status)">
                    {{ 'reports.status.' + row.status | transloco }}
                  </span>
                </div>
                <div
                  class="text-[13px] text-[var(--kh-color-text-2)]"
                  style="font-family: var(--kh-font-mono)"
                >
                  {{ row.createdAt | date: 'MMM d, HH:mm' }}
                </div>
                <div class="text-right">
                  <a
                    [routerLink]="['/people/reports', row.id]"
                    class="text-[13px] font-medium text-[var(--kh-color-accent)] hover:text-[var(--kh-color-accent-hover)]"
                  >
                    {{ 'reports.viewLink' | transloco }}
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
              {{ 'reports.loadMore' | transloco }}
            </button>
          </div>
        }
      </div>
    }
  `,
})
export class ReportsListComponent {
  private readonly api = inject(ReportsApiService);
  private readonly store = inject(ReportsStore);
  private readonly destroyRef = inject(DestroyRef);

  readonly statuses = REPORT_STATUSES;
  readonly targetTypes = REPORT_TARGET_TYPES;

  readonly items = signal<Report[]>([]);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly errorKey = signal<string | null>(null);
  readonly statusFilter = signal<ReportStatus | ''>('open');
  readonly targetTypeFilter = signal<ModerationTargetType | ''>('');
  readonly hasMore = signal(false);
  private nextCursor: string | undefined;

  constructor() {
    this.fetchFirstPage();
  }

  protected tabClass(active: boolean): string {
    return `${TAB_BASE} ${active ? TAB_ACTIVE : TAB_INACTIVE}`;
  }

  protected statusChipClass(status: ReportStatus): string {
    return `${STATUS_CHIP_BASE} ${STATUS_CHIP_TOKENS[status]}`;
  }

  protected typeChipClass(type: ModerationTargetType): string {
    return targetTypeChipClass(type);
  }

  onFilterChange(value: ReportStatus | ''): void {
    this.statusFilter.set(value);
    this.fetchFirstPage();
  }

  onTargetTypeFilterChange(value: ModerationTargetType | ''): void {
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
    this.api
      .getReports({ ...this.currentFilters(), cursor })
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

  private currentFilters(): { status?: ReportStatus; targetType?: ModerationTargetType } {
    const status = this.statusFilter();
    const targetType = this.targetTypeFilter();
    return { status: status || undefined, targetType: targetType || undefined };
  }

  private fetchFirstPage(): void {
    this.loading.set(true);
    this.errorKey.set(null);
    this.items.set([]);
    this.nextCursor = undefined;
    this.hasMore.set(false);
    this.api
      .getReports(this.currentFilters())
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
