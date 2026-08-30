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
  MODERATION_TARGET_TYPES,
  type ModerationQueueItem,
  type ModerationTargetType,
} from '@knowhub/contracts';

import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import { ModerationApiService } from './moderation-api.service';
import { ModerationQueueStore } from './moderation-queue-store.service';

const QUEUE_COLUMNS = [
  'title',
  'targetType',
  'authorId',
  'submittedAt',
  'revisionNo',
  'view',
] as const;

/**
 * `GET /moderation/queue` — unified across content, library items, tests and paths
 * (docs/05-API.md § Moderation (admin panel)). Optional `targetType` filter, cursor
 * "load more" pagination (matches `web`'s `SearchComponent` pattern), submitted-at
 * ordering exactly as the API serves it (no client-side re-sort).
 */
@Component({
  selector: 'app-moderation-queue',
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
      <h1 class="text-2xl font-semibold">{{ 'moderation.title' | transloco }}</h1>
      <p class="text-sm text-gray-600">{{ 'moderation.subtitle' | transloco }}</p>
    </header>

    <mat-button-toggle-group
      class="mb-6"
      [value]="targetTypeFilter()"
      (change)="onFilterChange($event.value)"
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
      <p class="text-gray-600">{{ 'moderation.empty' | transloco }}</p>
    } @else {
      <mat-card>
        <table mat-table [dataSource]="items()" class="w-full">
          <ng-container matColumnDef="title">
            <th mat-header-cell *matHeaderCellDef>{{ 'moderation.columnTitle' | transloco }}</th>
            <td mat-cell *matCellDef="let row">{{ row.title }}</td>
          </ng-container>

          <ng-container matColumnDef="targetType">
            <th mat-header-cell *matHeaderCellDef>
              {{ 'moderation.columnTargetType' | transloco }}
            </th>
            <td mat-cell *matCellDef="let row">
              {{ 'moderation.targetType.' + row.targetType | transloco }}
            </td>
          </ng-container>

          <ng-container matColumnDef="authorId">
            <th mat-header-cell *matHeaderCellDef>{{ 'moderation.columnAuthor' | transloco }}</th>
            <td mat-cell *matCellDef="let row">{{ row.authorId }}</td>
          </ng-container>

          <ng-container matColumnDef="submittedAt">
            <th mat-header-cell *matHeaderCellDef>
              {{ 'moderation.columnSubmitted' | transloco }}
            </th>
            <td mat-cell *matCellDef="let row">{{ row.submittedAt | date: 'short' }}</td>
          </ng-container>

          <ng-container matColumnDef="revisionNo">
            <th mat-header-cell *matHeaderCellDef>{{ 'moderation.columnRevision' | transloco }}</th>
            <td mat-cell *matCellDef="let row">{{ row.revisionNo ?? '—' }}</td>
          </ng-container>

          <ng-container matColumnDef="view">
            <th mat-header-cell *matHeaderCellDef></th>
            <td mat-cell *matCellDef="let row">
              <a
                mat-button
                color="primary"
                [routerLink]="['/moderation', row.targetType, row.targetId]"
              >
                {{ 'moderation.viewLink' | transloco }}
              </a>
            </td>
          </ng-container>

          <tr mat-header-row *matHeaderRowDef="columns"></tr>
          <tr
            mat-row
            *matRowDef="let row; columns: columns"
            [attr.data-target-id]="row.targetId"
          ></tr>
        </table>
      </mat-card>

      @if (hasMore()) {
        <div class="mt-4">
          <button mat-stroked-button type="button" [disabled]="loadingMore()" (click)="loadMore()">
            {{ 'moderation.loadMore' | transloco }}
          </button>
        </div>
      }
    }
  `,
})
export class ModerationQueueComponent {
  private readonly api = inject(ModerationApiService);
  private readonly store = inject(ModerationQueueStore);
  private readonly destroyRef = inject(DestroyRef);

  readonly columns = QUEUE_COLUMNS;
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
