import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import type { Report, ReportStatus } from '@knowhub/contracts';

import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import { ReportsApiService } from './reports-api.service';
import { ReportsStore } from './reports-store.service';

/** Safety cap for `searchListPage`'s sequential cursor walk — see `ModerationDetailComponent`. */
const MAX_LIST_SEARCH_PAGES = 200;

/**
 * Resolve view for one report: `POST /moderation/reports/{id}/resolve` with
 * `{ status: 'resolved' | 'dismissed' }` — no resolution-note field, see
 * `ReportsApiService`'s header comment. Mirrors `ModerationDetailComponent`
 * (`../moderation`): no single-item read, cache-first with a bounded cursor-page-walk
 * fallback on a cold cache.
 */
@Component({
  selector: 'app-report-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    RouterLink,
    TranslocoPipe,
    MatButtonModule,
    MatCardModule,
    MatProgressSpinnerModule,
  ],
  template: `
    <a routerLink="/people/reports" class="mb-4 inline-block text-sm text-gray-600 hover:underline">
      {{ 'reports.backToList' | transloco }}
    </a>

    @if (itemLoading()) {
      <mat-spinner diameter="32" />
    } @else if (resolved(); as status) {
      <mat-card class="p-4">
        <p role="status">{{ 'reports.detail.success.' + status | transloco }}</p>
      </mat-card>
    } @else if (item(); as row) {
      <mat-card class="mb-6 p-4">
        <h1 class="mb-3 text-xl font-semibold">{{ 'reports.detail.heading' | transloco }}</h1>
        <dl class="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
          <dt class="text-gray-500">{{ 'reports.detail.targetType' | transloco }}</dt>
          <dd>{{ 'moderation.targetType.' + row.targetType | transloco }}</dd>
          <dt class="text-gray-500">{{ 'reports.detail.targetId' | transloco }}</dt>
          <dd>{{ row.targetId }}</dd>
          <dt class="text-gray-500">{{ 'reports.detail.reporterId' | transloco }}</dt>
          <dd>{{ row.reporterId ?? ('reports.detail.reporterIdNone' | transloco) }}</dd>
          <dt class="text-gray-500">{{ 'reports.detail.filedAt' | transloco }}</dt>
          <dd>{{ row.createdAt | date: 'medium' }}</dd>
          <dt class="text-gray-500">{{ 'reports.detail.reason' | transloco }}</dt>
          <dd class="whitespace-pre-wrap">{{ row.reason }}</dd>
          <dt class="text-gray-500">{{ 'reports.detail.details' | transloco }}</dt>
          <dd class="whitespace-pre-wrap">
            {{ row.details ?? ('reports.detail.detailsNone' | transloco) }}
          </dd>
        </dl>
      </mat-card>

      @if (resolveErrorKey()) {
        <p
          class="mb-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
          role="alert"
        >
          {{ resolveErrorKey()! | transloco }}
        </p>
      }

      @if (row.status === 'open') {
        <div class="flex flex-wrap gap-4">
          <button
            mat-flat-button
            color="primary"
            type="button"
            [disabled]="resolving()"
            (click)="resolve(row, 'resolved')"
          >
            {{ 'reports.detail.markResolved' | transloco }}
          </button>
          <button
            mat-stroked-button
            color="warn"
            type="button"
            [disabled]="resolving()"
            (click)="resolve(row, 'dismissed')"
          >
            {{ 'reports.detail.dismiss' | transloco }}
          </button>
        </div>
      }
    } @else {
      <p class="text-gray-600">{{ 'reports.detail.notFoundInCache' | transloco }}</p>
    }
  `,
})
export class ReportDetailComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(ReportsApiService);
  private readonly store = inject(ReportsStore);
  private readonly destroyRef = inject(DestroyRef);

  readonly item = signal<Report | null>(null);
  readonly itemLoading = signal(true);
  readonly resolved = signal<ReportStatus | null>(null);
  readonly resolving = signal(false);
  readonly resolveErrorKey = signal<string | null>(null);

  constructor() {
    this.loadItem();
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
