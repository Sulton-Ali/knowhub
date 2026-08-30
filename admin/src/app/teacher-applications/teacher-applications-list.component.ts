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
  TEACHER_APPLICATION_STATUSES,
  type TeacherApplication,
  type TeacherApplicationStatus,
} from '@knowhub/contracts';

import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import { TeacherApplicationsApiService } from './teacher-applications-api.service';
import { TeacherApplicationsStore } from './teacher-applications-store.service';

const COLUMNS = ['userId', 'status', 'subjects', 'createdAt', 'view'] as const;

/**
 * `GET /moderation/applications` — optional `status` filter, cursor "load more"
 * pagination. Mirrors `ModerationQueueComponent` (`../moderation`).
 */
@Component({
  selector: 'app-teacher-applications-list',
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
      <h1 class="text-2xl font-semibold">{{ 'teacherApplications.title' | transloco }}</h1>
      <p class="text-sm text-gray-600">{{ 'teacherApplications.subtitle' | transloco }}</p>
    </header>

    <mat-button-toggle-group
      class="mb-6"
      [value]="statusFilter()"
      (change)="onFilterChange($event.value)"
      aria-label="status filter"
    >
      <mat-button-toggle value="">{{
        'teacherApplications.filterAll' | transloco
      }}</mat-button-toggle>
      @for (status of statuses; track status) {
        <mat-button-toggle [value]="status">
          {{ 'teacherApplications.status.' + status | transloco }}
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
      <p class="text-gray-600">{{ 'teacherApplications.empty' | transloco }}</p>
    } @else {
      <mat-card>
        <table mat-table [dataSource]="items()" class="w-full">
          <ng-container matColumnDef="userId">
            <th mat-header-cell *matHeaderCellDef>
              {{ 'teacherApplications.columnApplicant' | transloco }}
            </th>
            <td mat-cell *matCellDef="let row">{{ row.userId }}</td>
          </ng-container>

          <ng-container matColumnDef="status">
            <th mat-header-cell *matHeaderCellDef>
              {{ 'teacherApplications.columnStatus' | transloco }}
            </th>
            <td mat-cell *matCellDef="let row">
              {{ 'teacherApplications.status.' + row.status | transloco }}
            </td>
          </ng-container>

          <ng-container matColumnDef="subjects">
            <th mat-header-cell *matHeaderCellDef>
              {{ 'teacherApplications.columnSubjects' | transloco }}
            </th>
            <td mat-cell *matCellDef="let row">{{ row.subjectIds.length }}</td>
          </ng-container>

          <ng-container matColumnDef="createdAt">
            <th mat-header-cell *matHeaderCellDef>
              {{ 'teacherApplications.columnSubmitted' | transloco }}
            </th>
            <td mat-cell *matCellDef="let row">{{ row.createdAt | date: 'short' }}</td>
          </ng-container>

          <ng-container matColumnDef="view">
            <th mat-header-cell *matHeaderCellDef></th>
            <td mat-cell *matCellDef="let row">
              <a mat-button color="primary" [routerLink]="['/people/applications', row.id]">
                {{ 'teacherApplications.viewLink' | transloco }}
              </a>
            </td>
          </ng-container>

          <tr mat-header-row *matHeaderRowDef="columns"></tr>
          <tr
            mat-row
            *matRowDef="let row; columns: columns"
            [attr.data-application-id]="row.id"
          ></tr>
        </table>
      </mat-card>

      @if (hasMore()) {
        <div class="mt-4">
          <button mat-stroked-button type="button" [disabled]="loadingMore()" (click)="loadMore()">
            {{ 'teacherApplications.loadMore' | transloco }}
          </button>
        </div>
      }
    }
  `,
})
export class TeacherApplicationsListComponent {
  private readonly api = inject(TeacherApplicationsApiService);
  private readonly store = inject(TeacherApplicationsStore);
  private readonly destroyRef = inject(DestroyRef);

  readonly columns = COLUMNS;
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
