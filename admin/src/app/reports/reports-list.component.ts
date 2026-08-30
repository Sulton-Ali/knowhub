import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCardModule } from '@angular/material/card';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTableModule } from '@angular/material/table';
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
import { ReportsApiService } from './reports-api.service';
import { ReportsStore } from './reports-store.service';

const COLUMNS = ['targetType', 'reason', 'status', 'createdAt', 'view'] as const;

/**
 * `GET /moderation/reports` — optional `status` filter (defaults to `open` so the
 * moderator lands on their queue, not the full history) and `targetType` filter (per
 * `reportsQuerySchema` — `content`/`library_item`/`test`/`path`, same set
 * `ModerationQueueComponent` filters on), cursor "load more" pagination. Mirrors
 * `ModerationQueueComponent` (`../moderation`).
 */
@Component({
  selector: 'app-reports-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    RouterLink,
    TranslocoPipe,
    MatButtonModule,
    MatButtonToggleModule,
    MatCardModule,
    MatProgressSpinnerModule,
    MatTableModule,
  ],
  template: `
    <header class="mb-6">
      <h1 class="text-2xl font-semibold">{{ 'reports.title' | transloco }}</h1>
      <p class="text-sm text-gray-600">{{ 'reports.subtitle' | transloco }}</p>
    </header>

    <mat-button-toggle-group
      class="mb-6"
      [value]="statusFilter()"
      (change)="onFilterChange($event.value)"
      aria-label="status filter"
    >
      <mat-button-toggle value="">{{ 'reports.filterAll' | transloco }}</mat-button-toggle>
      @for (status of statuses; track status) {
        <mat-button-toggle [value]="status">
          {{ 'reports.status.' + status | transloco }}
        </mat-button-toggle>
      }
    </mat-button-toggle-group>

    <mat-button-toggle-group
      class="mb-6"
      [value]="targetTypeFilter()"
      (change)="onTargetTypeFilterChange($event.value)"
      aria-label="target type filter"
    >
      <mat-button-toggle value="">{{ 'moderation.filterAll' | transloco }}</mat-button-toggle>
      @for (type of targetTypes; track type) {
        <mat-button-toggle [value]="type">
          {{ 'moderation.targetType.' + type | transloco }}
        </mat-button-toggle>
      }
    </mat-button-toggle-group>

    @if (loading()) {
      <mat-spinner diameter="32" />
    } @else if (errorKey()) {
      <p
        class="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
        role="alert"
      >
        {{ errorKey()! | transloco }}
      </p>
    } @else if (items().length === 0) {
      <p class="text-gray-600">{{ 'reports.empty' | transloco }}</p>
    } @else {
      <mat-card>
        <table mat-table [dataSource]="items()" class="w-full">
          <ng-container matColumnDef="targetType">
            <th mat-header-cell *matHeaderCellDef>{{ 'reports.columnTargetType' | transloco }}</th>
            <td mat-cell *matCellDef="let row">
              {{ 'moderation.targetType.' + row.targetType | transloco }}
            </td>
          </ng-container>

          <ng-container matColumnDef="reason">
            <th mat-header-cell *matHeaderCellDef>{{ 'reports.columnReason' | transloco }}</th>
            <td mat-cell *matCellDef="let row">{{ row.reason }}</td>
          </ng-container>

          <ng-container matColumnDef="status">
            <th mat-header-cell *matHeaderCellDef>{{ 'reports.columnStatus' | transloco }}</th>
            <td mat-cell *matCellDef="let row">{{ 'reports.status.' + row.status | transloco }}</td>
          </ng-container>

          <ng-container matColumnDef="createdAt">
            <th mat-header-cell *matHeaderCellDef>{{ 'reports.columnFiled' | transloco }}</th>
            <td mat-cell *matCellDef="let row">{{ row.createdAt | date: 'short' }}</td>
          </ng-container>

          <ng-container matColumnDef="view">
            <th mat-header-cell *matHeaderCellDef></th>
            <td mat-cell *matCellDef="let row">
              <a mat-button color="primary" [routerLink]="['/people/reports', row.id]">
                {{ 'reports.viewLink' | transloco }}
              </a>
            </td>
          </ng-container>

          <tr mat-header-row *matHeaderRowDef="columns"></tr>
          <tr mat-row *matRowDef="let row; columns: columns" [attr.data-report-id]="row.id"></tr>
        </table>
      </mat-card>

      @if (hasMore()) {
        <div class="mt-4">
          <button mat-stroked-button type="button" [disabled]="loadingMore()" (click)="loadMore()">
            {{ 'reports.loadMore' | transloco }}
          </button>
        </div>
      }
    }
  `,
})
export class ReportsListComponent {
  private readonly api = inject(ReportsApiService);
  private readonly store = inject(ReportsStore);
  private readonly destroyRef = inject(DestroyRef);

  readonly columns = COLUMNS;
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
