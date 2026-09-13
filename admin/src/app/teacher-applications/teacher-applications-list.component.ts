import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import {
  TEACHER_APPLICATION_STATUSES,
  type TeacherApplication,
  type TeacherApplicationStatus,
} from '@knowhub/contracts';

import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import { PageHeaderComponent } from '../shared/page-header/page-header.component';
import { TeacherApplicationsApiService } from './teacher-applications-api.service';
import { TeacherApplicationsStore } from './teacher-applications-store.service';

/** Segmented-tab pill — same shape as `ModerationQueueComponent`'s (`../moderation`). */
const TAB_BASE = 'cursor-pointer rounded-[7px] px-[14px] py-[5px] text-[13px] font-medium';
const TAB_ACTIVE =
  'bg-[var(--kh-color-surface)] text-[var(--kh-color-ink)] shadow-[var(--kh-shadow-sm)]';
const TAB_INACTIVE = 'text-[var(--kh-color-text-2)] hover:text-[var(--kh-color-ink)]';

/** Small tinted-pill status chip — same architecture as `AdminUsersListComponent`'s
 * account-status chip (`../roles`): border + tint + text, no dot (the dot variant is
 * reserved for the single bigger chip on a detail page's meta row). */
const STATUS_CHIP_BASE =
  'inline-flex w-fit items-center rounded-[var(--kh-radius-chip)] border px-2 py-[2px] text-[12px] font-medium';
const STATUS_CHIP_TOKENS: Record<TeacherApplicationStatus, string> = {
  pending:
    'border-[var(--kh-status-in-review-border)] bg-[var(--kh-status-in-review-bg)] text-[var(--kh-status-in-review-text)]',
  verified:
    'border-[var(--kh-status-published-border)] bg-[var(--kh-status-published-bg)] text-[var(--kh-status-published-text)]',
  rejected:
    'border-[var(--kh-status-rejected-border)] bg-[var(--kh-status-rejected-bg)] text-[var(--kh-status-rejected-text)]',
};

/**
 * `GET /moderation/applications` — optional `status` filter, cursor "load more"
 * pagination. Mirrors `ModerationQueueComponent` (`../moderation`).
 *
 * Restyled to the design system (Phase 7.5 C5, `docs/06-ROADMAP.md`) — segmented status
 * tabs, a card-wrapped table with a status chip and a real empty state (icon + heading +
 * hint), following `ModerationQueueComponent`'s layout. Angular Material is dropped, same
 * posture as every other C2–C4 restyle. Filtering, cursor pagination and row data are
 * unchanged — this is a pure restyle.
 */
@Component({
  selector: 'app-teacher-applications-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink, TranslocoPipe, PageHeaderComponent],
  template: `
    <kh-page-header
      [heading]="'teacherApplications.title' | transloco"
      [subtitle]="'teacherApplications.subtitle' | transloco"
    >
      <div
        khActions
        class="flex gap-1 rounded-[9px] bg-[var(--kh-color-subtle)] p-[3px]"
        role="tablist"
        aria-label="status filter"
      >
        <button
          type="button"
          role="tab"
          [attr.aria-selected]="statusFilter() === ''"
          [class]="tabClass('')"
          (click)="onFilterChange('')"
        >
          {{ 'teacherApplications.filterAll' | transloco }}
        </button>
        @for (status of statuses; track status) {
          <button
            type="button"
            role="tab"
            [attr.aria-selected]="statusFilter() === status"
            [class]="tabClass(status)"
            (click)="onFilterChange(status)"
          >
            {{ 'teacherApplications.status.' + status | transloco }}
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
            <circle cx="10" cy="7" r="3"></circle>
            <path d="M4.5 16.5 C4.5 13 7 11.5 10 11.5 C13 11.5 15.5 13 15.5 16.5"></path>
            <path d="M13.5 4.5 L15.5 6.5 L18.5 3"></path>
          </svg>
        </span>
        <div class="flex flex-col gap-1">
          <p class="text-[var(--kh-text-base)] font-semibold">
            {{ 'teacherApplications.empty' | transloco }}
          </p>
          <p class="text-[var(--kh-text-sm)] text-[var(--kh-color-text-2)]">
            {{ 'teacherApplications.emptyHint' | transloco }}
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
              class="grid grid-cols-[2fr_1fr_1fr_1.2fr_0.8fr] gap-2 border-b border-[var(--kh-color-border)] bg-[var(--kh-color-page)] px-5 py-[10px] text-[12px] font-medium tracking-[0.04em] text-[var(--kh-color-text-2)] uppercase"
            >
              <div>{{ 'teacherApplications.columnApplicant' | transloco }}</div>
              <div>{{ 'teacherApplications.columnStatus' | transloco }}</div>
              <div>{{ 'teacherApplications.columnSubjects' | transloco }}</div>
              <div>{{ 'teacherApplications.columnSubmitted' | transloco }}</div>
              <div></div>
            </div>

            @for (row of items(); track row.id) {
              <div
                class="grid grid-cols-[2fr_1fr_1fr_1.2fr_0.8fr] items-center gap-2 border-b border-[var(--kh-color-subtle)] px-5 py-[13px] text-[14px] last:border-b-0"
                [attr.data-application-id]="row.id"
              >
                <div class="truncate font-medium">{{ row.userId }}</div>
                <div>
                  <span [class]="statusChipClass(row.status)">
                    {{ 'teacherApplications.status.' + row.status | transloco }}
                  </span>
                </div>
                <div class="text-[var(--kh-color-text-2)]">{{ row.subjectIds.length }}</div>
                <div
                  class="text-[13px] text-[var(--kh-color-text-2)]"
                  style="font-family: var(--kh-font-mono)"
                >
                  {{ row.createdAt | date: 'MMM d, HH:mm' }}
                </div>
                <div class="text-right">
                  <a
                    [routerLink]="['/people/applications', row.id]"
                    class="text-[13px] font-medium text-[var(--kh-color-accent)] hover:text-[var(--kh-color-accent-hover)]"
                  >
                    {{ 'teacherApplications.viewLink' | transloco }}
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
              {{ 'teacherApplications.loadMore' | transloco }}
            </button>
          </div>
        }
      </div>
    }
  `,
})
export class TeacherApplicationsListComponent {
  private readonly api = inject(TeacherApplicationsApiService);
  private readonly store = inject(TeacherApplicationsStore);
  private readonly destroyRef = inject(DestroyRef);

  readonly statuses = TEACHER_APPLICATION_STATUSES;

  readonly items = signal<TeacherApplication[]>([]);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly errorKey = signal<string | null>(null);
  readonly statusFilter = signal<TeacherApplicationStatus | ''>('');
  readonly hasMore = signal(false);
  private nextCursor: string | undefined;

  constructor() {
    this.fetchFirstPage();
  }

  protected tabClass(status: TeacherApplicationStatus | ''): string {
    return `${TAB_BASE} ${this.statusFilter() === status ? TAB_ACTIVE : TAB_INACTIVE}`;
  }

  protected statusChipClass(status: TeacherApplicationStatus): string {
    return `${STATUS_CHIP_BASE} ${STATUS_CHIP_TOKENS[status]}`;
  }

  onFilterChange(value: TeacherApplicationStatus | ''): void {
    this.statusFilter.set(value);
    this.fetchFirstPage();
  }

  loadMore(): void {
    const cursor = this.nextCursor;
    if (!cursor || this.loadingMore() || this.loading()) {
      return;
    }
    this.loadingMore.set(true);
    this.errorKey.set(null);
    const filter = this.statusFilter();
    this.api
      .getApplications({ status: filter || undefined, cursor })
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
    const filter = this.statusFilter();
    this.api
      .getApplications({ status: filter || undefined })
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
