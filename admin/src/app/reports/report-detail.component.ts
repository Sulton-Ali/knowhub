import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import type { Report, ReportStatus } from '@knowhub/contracts';

import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import { targetTypeChipClass } from '../moderation/target-type-chip.util';
import { ReportsApiService } from './reports-api.service';
import { ReportsStore } from './reports-store.service';

/** Safety cap for `searchListPage`'s sequential cursor walk — see `ModerationDetailComponent`. */
const MAX_LIST_SEARCH_PAGES = 200;

const STATUS_CHIP_TOKENS: Record<ReportStatus, string> = {
  open: 'border-[var(--kh-status-in-review-border)] bg-[var(--kh-status-in-review-bg)] text-[var(--kh-status-in-review-text)]',
  resolved:
    'border-[var(--kh-status-published-border)] bg-[var(--kh-status-published-bg)] text-[var(--kh-status-published-text)]',
  dismissed:
    'border-[var(--kh-status-draft-border)] bg-[var(--kh-status-draft-bg)] text-[var(--kh-status-draft-text)]',
};
const STATUS_DOT_TOKENS: Record<ReportStatus, string> = {
  open: 'bg-[var(--kh-status-in-review-dot)]',
  resolved: 'bg-[var(--kh-status-published-dot)]',
  dismissed: 'bg-[var(--kh-status-draft-dot)]',
};

const ERROR_BANNER_CLASS =
  'rounded-[var(--kh-radius-control)] border border-[var(--kh-status-rejected-border)] bg-[var(--kh-status-rejected-bg)] px-3 py-2 text-[var(--kh-text-sm)] text-[var(--kh-status-rejected-text)]';

/**
 * Resolve view for one report: `POST /moderation/reports/{id}/resolve` with
 * `{ status: 'resolved' | 'dismissed' }` — no resolution-note field, see
 * `ReportsApiService`'s header comment. Mirrors `ModerationDetailComponent`
 * (`../moderation`): no single-item read, cache-first with a bounded cursor-page-walk
 * fallback on a cold cache.
 *
 * Restyled to the design system (Phase 7.5 C5, `docs/06-ROADMAP.md`) — breadcrumb, title +
 * status chip + meta row, a two-column layout, mirroring `ModerationDetailComponent`'s
 * canonical detail layout. Angular Material is dropped, same posture as every other C2–C4
 * restyle. Resolve logic and API calls are unchanged — this is a pure restyle.
 */
@Component({
  selector: 'app-report-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink, TranslocoPipe],
  template: `
    <nav class="mb-4 flex items-center gap-2 text-[13px] text-[var(--kh-color-text-2)]">
      <a
        routerLink="/people/reports"
        class="inline-flex items-center gap-[6px] font-medium text-[var(--kh-color-accent)] hover:text-[var(--kh-color-accent-hover)]"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          aria-hidden="true"
        >
          <path d="M10 3 L5 8 L10 13"></path>
        </svg>
        {{ 'reports.backToList' | transloco }}
      </a>
      <span class="text-[var(--kh-color-border-strong)]">/</span>
      <span>{{ 'reports.detail.heading' | transloco }}</span>
    </nav>

    @if (itemLoading()) {
      <div class="flex justify-center py-16">
        <div
          class="h-8 w-8 animate-spin rounded-full border-2 border-[var(--kh-color-border)] border-t-[var(--kh-color-accent)]"
          role="status"
        ></div>
      </div>
    } @else if (resolved(); as status) {
      <div
        class="rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] p-4 shadow-[var(--kh-shadow-sm)]"
      >
        <p role="status">{{ 'reports.detail.success.' + status | transloco }}</p>
      </div>
    } @else if (item(); as row) {
      <div class="mb-5 flex flex-col gap-2">
        <div class="flex flex-wrap items-center gap-3">
          <h1 class="text-[var(--kh-text-xl)] font-semibold tracking-[-0.01em]">
            {{ 'reports.detail.heading' | transloco }}
          </h1>
          <span [class]="statusChipClass(row.status)">
            <span [class]="'h-[6px] w-[6px] rounded-full ' + statusDotClass(row.status)"></span>
            {{ 'reports.status.' + row.status | transloco }}
          </span>
        </div>
        <div class="flex flex-wrap items-center gap-4 text-[13px] text-[var(--kh-color-text-2)]">
          <span [class]="typeChipClass(row.targetType)">
            {{ 'moderation.targetType.' + row.targetType | transloco }}
          </span>
          <span>
            {{ 'reports.detail.reporterId' | transloco }}:
            {{ row.reporterId ?? ('reports.detail.reporterIdNone' | transloco) }}
          </span>
          <span style="font-family: var(--kh-font-mono)">
            {{ 'reports.detail.filedAt' | transloco }}: {{ row.createdAt | date: 'MMM d, HH:mm' }}
          </span>
        </div>
      </div>

      <div class="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div
          class="flex min-w-0 flex-col gap-4 rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] p-5 shadow-[var(--kh-shadow-sm)]"
        >
          <dl class="grid grid-cols-1 gap-4 text-[14px]">
            <div>
              <dt class="mb-1 text-[12px] text-[var(--kh-color-text-3)]">
                {{ 'reports.detail.targetId' | transloco }}
              </dt>
              <dd style="font-family: var(--kh-font-mono)">{{ row.targetId }}</dd>
            </div>
            <div>
              <dt class="mb-1 text-[12px] text-[var(--kh-color-text-3)]">
                {{ 'reports.detail.reason' | transloco }}
              </dt>
              <dd class="whitespace-pre-wrap">{{ row.reason }}</dd>
            </div>
            <div>
              <dt class="mb-1 text-[12px] text-[var(--kh-color-text-3)]">
                {{ 'reports.detail.details' | transloco }}
              </dt>
              <dd class="whitespace-pre-wrap">
                {{ row.details ?? ('reports.detail.detailsNone' | transloco) }}
              </dd>
            </div>
          </dl>
        </div>

        <div class="flex flex-col gap-4">
          @if (resolveErrorKey()) {
            <p [class]="ERROR_BANNER_CLASS" role="alert">{{ resolveErrorKey()! | transloco }}</p>
          }

          @if (row.status === 'open') {
            <div
              class="flex flex-col gap-[14px] rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] p-5 shadow-[var(--kh-shadow-sm)]"
            >
              <div class="text-[14px] font-semibold">
                {{ 'reports.detail.heading' | transloco }}
              </div>

              <button
                type="button"
                class="h-10 cursor-pointer rounded-[var(--kh-radius-control)] bg-[var(--kh-color-accent)] text-[14px] font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
                [disabled]="resolving()"
                (click)="resolve(row, 'resolved')"
              >
                {{ 'reports.detail.markResolved' | transloco }}
              </button>

              <button
                type="button"
                class="h-[38px] cursor-pointer rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] text-[14px] font-medium text-[var(--kh-color-text-2)] disabled:cursor-not-allowed disabled:opacity-60"
                [disabled]="resolving()"
                (click)="resolve(row, 'dismissed')"
              >
                {{ 'reports.detail.dismiss' | transloco }}
              </button>
            </div>
          }
        </div>
      </div>
    } @else {
      <p class="text-[13px] text-[var(--kh-color-text-2)]">
        {{ 'reports.detail.notFoundInCache' | transloco }}
      </p>
    }
  `,
})
export class ReportDetailComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(ReportsApiService);
  private readonly store = inject(ReportsStore);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly ERROR_BANNER_CLASS = ERROR_BANNER_CLASS;

  readonly item = signal<Report | null>(null);
  readonly itemLoading = signal(true);
  readonly resolved = signal<ReportStatus | null>(null);
  readonly resolving = signal(false);
  readonly resolveErrorKey = signal<string | null>(null);

  constructor() {
    this.loadItem();
  }

  protected statusChipClass(status: ReportStatus): string {
    return `inline-flex items-center gap-[6px] rounded-[var(--kh-radius-chip)] border px-[10px] py-[3px] text-[12px] font-medium ${STATUS_CHIP_TOKENS[status]}`;
  }

  protected statusDotClass(status: ReportStatus): string {
    return STATUS_DOT_TOKENS[status];
  }

  protected typeChipClass(type: Report['targetType']): string {
    return targetTypeChipClass(type);
  }

  resolve(row: Report, status: 'resolved' | 'dismissed'): void {
    if (this.resolving()) {
      return;
    }
    this.resolving.set(true);
    this.resolveErrorKey.set(null);
    this.api
      .resolve(row.id, { status })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) => {
          this.store.put([updated]);
          this.resolved.set(updated.status);
          this.resolving.set(false);
        },
        error: (error: unknown) => {
          this.resolveErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
          this.resolving.set(false);
        },
      });
  }

  private loadItem(): void {
    const id = this.route.snapshot.paramMap.get('id') ?? '';
    if (!id) {
      this.itemLoading.set(false);
      return;
    }

    const cached = this.store.find(id);
    if (cached) {
      this.item.set(cached);
      this.itemLoading.set(false);
      return;
    }

    this.searchListPage(id, undefined, 0);
  }

  /** Sequential cursor walk over `GET /moderation/reports` — see `ModerationDetailComponent`. */
  private searchListPage(id: string, cursor: string | undefined, pageCount: number): void {
    if (pageCount >= MAX_LIST_SEARCH_PAGES) {
      this.itemLoading.set(false);
      return;
    }
    this.api
      .getReports({ cursor })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.store.put(page.data);
          const found = page.data.find((row) => row.id === id);
          if (found) {
            this.item.set(found);
            this.itemLoading.set(false);
            return;
          }
          if (page.meta.hasMore && page.meta.nextCursor) {
            this.searchListPage(id, page.meta.nextCursor, pageCount + 1);
            return;
          }
          this.itemLoading.set(false);
        },
        error: () => {
          this.itemLoading.set(false);
        },
      });
  }
}
