import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import type { AdminStatsResponse } from '@knowhub/contracts';

import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import { DashboardApiService } from './dashboard-api.service';

/**
 * The admin app's landing screen — `GET /admin/stats` (docs/05-API.md § Moderation
 * (admin panel), roadmap "Platform dashboard"). Moderator-only; every field is computed
 * server-side at request time (`AGENTS.md` hard rule 7 — nothing here is cached), so this
 * screen is a single stateless read with a manual refresh affordance, not a live feed.
 *
 * `passRatePercent` is `null` on an empty denominator (no graded attempts yet) — rendered
 * as an em dash rather than `0%`, same "null-not-zero" posture the contract's own header
 * comment pins against `GET /tests/{testId}/analytics`.
 *
 * Restyle (Phase 7.5 C3, `docs/06-ROADMAP.md`): layout, tokens and icons are copied from
 * the owner-approved mockup (`AdminDashboard.dc.html`), reusing the C1 shell's
 * `stroke="currentColor"` icon convention and `--kh-*` custom properties instead of
 * hard-coded hex/px. Angular Material (`mat-card`/`mat-button`/`mat-spinner`) is dropped
 * for this page in favour of plain elements, matching the shell's own posture — the
 * mockup's card shadows/radii don't map cleanly onto Material's defaults. Data fetching,
 * loading/error handling and the refresh affordance are unchanged: this is a pure restyle.
 *
 * The mockup's bottom card reads "Queue is aging / oldest pending item was submitted 2
 * days ago" — that needs an oldest-pending-item timestamp `adminStatsResponseSchema`
 * (`packages/contracts/src/admin.ts`) does not carry. Per this task's brief, that is a
 * data gap to report, not a reason to extend the API: the card here uses the simpler,
 * already-available `moderationQueueDepth` count instead (`dashboard.reviewPrompt.body`).
 */
@Component({
  selector: 'app-platform-dashboard',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, TranslocoPipe, RouterLink],
  template: `
    <header class="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div class="flex flex-col gap-1">
        <h1 class="text-[var(--kh-text-xl)] font-semibold tracking-[-0.01em]">
          {{ 'dashboard.title' | transloco }}
        </h1>
        <p class="text-[var(--kh-text-sm)] text-[var(--kh-color-text-2)]">
          @if (stats(); as row) {
            {{ 'dashboard.computedAt' | transloco }} {{ row.computedAt | date: 'medium' }}
          } @else {
            {{ 'dashboard.subtitle' | transloco }}
          }
        </p>
      </div>
      <button
        type="button"
        class="flex h-[var(--kh-control-height)] items-center gap-2 rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] px-[14px] text-[var(--kh-text-base)] font-medium text-[var(--kh-color-text-2)] shadow-[var(--kh-shadow-sm)] disabled:cursor-not-allowed disabled:opacity-60"
        [disabled]="loading()"
        (click)="refresh()"
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          aria-hidden="true"
        >
          <path d="M13.5 8 A5.5 5.5 0 1 1 11.6 3.9"></path>
          <path d="M11.5 1.5 L11.8 4.2 L9.1 4.5"></path>
        </svg>
        {{ 'dashboard.refresh' | transloco }}
      </button>
    </header>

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
    } @else if (stats(); as row) {
      <div class="mb-5 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
        <div
          class="flex flex-col gap-3 rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] p-5 shadow-[var(--kh-shadow-sm)]"
        >
          <div class="flex items-center justify-between">
            <span class="text-[var(--kh-text-sm)] font-medium text-[var(--kh-color-text-2)]">
              {{ 'dashboard.users.heading' | transloco }}
            </span>
            <span
              class="flex h-[34px] w-[34px] items-center justify-center rounded-[9px] bg-[var(--kh-color-accent-subtle)] text-[var(--kh-color-accent)]"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 18 18"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
                aria-hidden="true"
              >
                <circle cx="9" cy="6" r="2.5"></circle>
                <path d="M4.5 14.5 C4.5 12 6.5 10.8 9 10.8 C11.5 10.8 13.5 12 13.5 14.5"></path>
              </svg>
            </span>
          </div>
          <p
            class="text-[var(--kh-text-2xl)] font-semibold tracking-[-0.02em]"
            data-stat="users-total"
          >
            {{ row.users.total }}
          </p>
          <p class="text-[var(--kh-text-sm)] text-[var(--kh-color-text-2)]">
            {{ 'dashboard.users.students' | transloco: { count: row.users.students } }} ·
            {{ 'dashboard.users.teachers' | transloco: { count: row.users.teachers } }}
          </p>
        </div>

        <div
          class="flex flex-col gap-3 rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] p-5 shadow-[var(--kh-shadow-sm)]"
        >
          <div class="flex items-center justify-between">
            <span class="text-[var(--kh-text-sm)] font-medium text-[var(--kh-color-text-2)]">
              {{ 'dashboard.content.heading' | transloco }}
            </span>
            <span
              class="flex h-[34px] w-[34px] items-center justify-center rounded-[9px] bg-[var(--kh-color-accent-subtle)] text-[var(--kh-color-accent)]"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 18 18"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
                aria-hidden="true"
              >
                <path d="M4 3 H14 V15 H4 Z"></path>
                <path d="M6.5 6.5 H11.5"></path>
                <path d="M6.5 9.5 H11.5"></path>
                <path d="M6.5 12.5 H9.5"></path>
              </svg>
            </span>
          </div>
          <p
            class="text-[var(--kh-text-2xl)] font-semibold tracking-[-0.02em]"
            data-stat="content-published"
          >
            {{ row.content.published }}
          </p>
          <p class="text-[var(--kh-text-sm)] text-[var(--kh-color-text-2)]">
            {{ 'dashboard.content.published' | transloco }} ·
            <span class="font-medium text-[var(--kh-status-in-review-text)]">
              {{ 'dashboard.content.inReview' | transloco: { count: row.content.inReview } }}
            </span>
          </p>
        </div>

        <div
          class="flex flex-col gap-3 rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] p-5 shadow-[var(--kh-shadow-sm)]"
        >
          <div class="flex items-center justify-between">
            <span class="text-[var(--kh-text-sm)] font-medium text-[var(--kh-color-text-2)]">
              {{ 'dashboard.attempts.heading' | transloco }}
            </span>
            <span
              class="flex h-[34px] w-[34px] items-center justify-center rounded-[9px] bg-[var(--kh-color-accent-subtle)] text-[var(--kh-color-accent)]"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 18 18"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
                aria-hidden="true"
              >
                <path d="M3.5 9.5 L7 13 L14.5 4.5"></path>
              </svg>
            </span>
          </div>
          <p
            class="text-[var(--kh-text-2xl)] font-semibold tracking-[-0.02em]"
            data-stat="attempts-graded"
          >
            {{ row.attempts.graded }}
          </p>
          <p
            class="text-[var(--kh-text-sm)] text-[var(--kh-color-text-2)]"
            data-stat="attempts-pass-rate"
          >
            {{ 'dashboard.attempts.graded' | transloco }} ·
            {{ 'dashboard.attempts.passed' | transloco: { count: row.attempts.passed } }} ·
            <span class="sr-only">{{ 'dashboard.attempts.passRate' | transloco }}:</span>
            <span class="[font-family:var(--kh-font-mono)]">
              {{ row.attempts.passRatePercent === null ? '—' : row.attempts.passRatePercent + '%' }}
            </span>
          </p>
        </div>

        <div
          class="flex flex-col gap-3 rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] p-5 shadow-[var(--kh-shadow-sm)]"
        >
          <div class="flex items-center justify-between">
            <span class="text-[var(--kh-text-sm)] font-medium text-[var(--kh-color-text-2)]">
              {{ 'dashboard.queueDepth.heading' | transloco }}
            </span>
            <span
              class="flex h-[34px] w-[34px] items-center justify-center rounded-[9px] bg-[var(--kh-status-in-review-bg)] text-[var(--kh-status-in-review-dot)]"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 18 18"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
                aria-hidden="true"
              >
                <circle cx="9" cy="9" r="6.5"></circle>
                <path d="M9 5.5 V9.5 L11.5 11"></path>
              </svg>
            </span>
          </div>
          <p
            class="text-[var(--kh-text-2xl)] font-semibold tracking-[-0.02em]"
            data-stat="queue-depth"
          >
            {{ row.moderationQueueDepth }}
          </p>
          <p class="text-[var(--kh-text-sm)]">
            <a
              routerLink="/moderation"
              class="font-medium text-[var(--kh-color-accent)] hover:text-[var(--kh-color-accent-hover)]"
            >
              {{ 'dashboard.queueDepth.openQueue' | transloco }}
              <span aria-hidden="true">→</span>
            </a>
          </p>
        </div>
      </div>

      <div
        class="flex items-center justify-between rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] p-5 px-6 shadow-[var(--kh-shadow-sm)]"
      >
        <p class="text-[var(--kh-text-base)] font-semibold" data-stat="review-prompt-body">
          {{ 'dashboard.reviewPrompt.body' | transloco: { count: row.moderationQueueDepth } }}
        </p>
        <a
          routerLink="/moderation"
          class="flex h-[var(--kh-control-height)] items-center rounded-[var(--kh-radius-control)] bg-[var(--kh-color-accent)] px-4 text-[var(--kh-text-base)] font-medium text-white hover:bg-[var(--kh-color-accent-hover)]"
        >
          {{ 'dashboard.reviewPrompt.action' | transloco }}
        </a>
      </div>
    }
  `,
})
export class PlatformDashboardComponent {
  private readonly api = inject(DashboardApiService);
  private readonly destroyRef = inject(DestroyRef);

  readonly stats = signal<AdminStatsResponse | null>(null);
  readonly loading = signal(true);
  readonly errorKey = signal<string | null>(null);

  constructor() {
    this.refresh();
  }

  refresh(): void {
    this.loading.set(true);
    this.errorKey.set(null);
    this.api
      .getStats()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (row) => {
          this.stats.set(row);
          this.loading.set(false);
        },
        error: (error: unknown) => {
          this.errorKey.set(`errors.${knowhubApiErrorCode(error)}`);
          this.loading.set(false);
        },
      });
  }
}
