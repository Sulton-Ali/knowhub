import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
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
 */
@Component({
  selector: 'app-platform-dashboard',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, TranslocoPipe, MatButtonModule, MatCardModule, MatProgressSpinnerModule],
  template: `
    <header class="mb-6 flex flex-wrap items-center justify-between gap-4">
      <div>
        <h1 class="text-2xl font-semibold">{{ 'dashboard.title' | transloco }}</h1>
        <p class="text-sm text-gray-600">{{ 'dashboard.subtitle' | transloco }}</p>
      </div>
      <button mat-stroked-button type="button" [disabled]="loading()" (click)="refresh()">
        {{ 'dashboard.refresh' | transloco }}
      </button>
    </header>

    @if (loading()) {
      <mat-spinner diameter="32" />
    } @else if (errorKey()) {
      <p
        class="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
        role="alert"
      >
        {{ errorKey()! | transloco }}
      </p>
    } @else if (stats(); as row) {
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <mat-card class="p-4">
          <h2 class="text-sm font-medium text-gray-500">
            {{ 'dashboard.users.heading' | transloco }}
          </h2>
          <p class="text-3xl font-semibold" data-stat="users-total">{{ row.users.total }}</p>
          <p class="text-sm text-gray-600">
            {{ 'dashboard.users.students' | transloco: { count: row.users.students } }}
          </p>
          <p class="text-sm text-gray-600">
            {{ 'dashboard.users.teachers' | transloco: { count: row.users.teachers } }}
          </p>
        </mat-card>

        <mat-card class="p-4">
          <h2 class="text-sm font-medium text-gray-500">
            {{ 'dashboard.content.heading' | transloco }}
          </h2>
          <p class="text-3xl font-semibold" data-stat="content-published">
            {{ row.content.published }}
          </p>
          <p class="text-sm text-gray-600">
            {{ 'dashboard.content.inReview' | transloco: { count: row.content.inReview } }}
          </p>
        </mat-card>

        <mat-card class="p-4">
          <h2 class="text-sm font-medium text-gray-500">
            {{ 'dashboard.attempts.heading' | transloco }}
          </h2>
          <p class="text-3xl font-semibold" data-stat="attempts-graded">
            {{ row.attempts.graded }}
          </p>
          <p class="text-sm text-gray-600">
            {{ 'dashboard.attempts.passed' | transloco: { count: row.attempts.passed } }}
          </p>
          <p class="text-sm text-gray-600" data-stat="attempts-pass-rate">
            {{ 'dashboard.attempts.passRate' | transloco }}:
            {{ row.attempts.passRatePercent === null ? '—' : row.attempts.passRatePercent + '%' }}
          </p>
        </mat-card>

        <mat-card class="p-4">
          <h2 class="text-sm font-medium text-gray-500">
            {{ 'dashboard.queueDepth.heading' | transloco }}
          </h2>
          <p class="text-3xl font-semibold" data-stat="queue-depth">
            {{ row.moderationQueueDepth }}
          </p>
        </mat-card>
      </div>

      <p class="mt-6 text-xs text-gray-500">
        {{ 'dashboard.computedAt' | transloco }}: {{ row.computedAt | date: 'medium' }}
      </p>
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
