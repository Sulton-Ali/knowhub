import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTableModule } from '@angular/material/table';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import {
  ACCOUNT_STATUSES,
  USER_ROLES,
  type AccountStatus,
  type AdminUser,
  type UserRole,
} from '@knowhub/contracts';

import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import { AdminUsersApiService } from './admin-users-api.service';
import { AdminUsersStore } from './admin-users-store.service';

const COLUMNS = ['email', 'name', 'status', 'roles', 'view'] as const;

/**
 * `GET /admin/users` — super_admin only. Optional `role`/`status`/`q` filters
 * (`packages/contracts/src/admin.ts` flags these as a reasonable-but-unpinned reading of
 * "an admin user-management screen"), cursor "load more" pagination. Mirrors
 * `ModerationQueueComponent` (`../moderation`).
 */
@Component({
  selector: 'app-admin-users-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    RouterLink,
    TranslocoPipe,
    MatButtonModule,
    MatButtonToggleModule,
    MatCardModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressSpinnerModule,
    MatTableModule,
  ],
  template: `
    <header class="mb-6">
      <h1 class="text-2xl font-semibold">{{ 'roles.title' | transloco }}</h1>
      <p class="text-sm text-gray-600">{{ 'roles.subtitle' | transloco }}</p>
    </header>

    <form
      class="mb-4 flex flex-wrap items-end gap-4"
      [formGroup]="searchForm"
      (ngSubmit)="onSearch()"
    >
      <mat-form-field appearance="outline" subscriptSizing="dynamic">
        <mat-label>{{ 'roles.searchLabel' | transloco }}</mat-label>
        <input matInput formControlName="q" />
      </mat-form-field>
      <button mat-stroked-button type="submit">{{ 'roles.searchButton' | transloco }}</button>
    </form>

    <mat-button-toggle-group
      class="mb-6"
      [value]="roleFilter()"
      (change)="onRoleFilterChange($event.value)"
      aria-label="role filter"
    >
      <mat-button-toggle value="">{{ 'roles.filterAll' | transloco }}</mat-button-toggle>
      @for (role of roles; track role) {
        <mat-button-toggle [value]="role">{{ 'roles.role.' + role | transloco }}</mat-button-toggle>
      }
    </mat-button-toggle-group>

    <mat-button-toggle-group
      class="mb-6"
      [value]="statusFilter()"
      (change)="onStatusFilterChange($event.value)"
      aria-label="account status filter"
    >
      <mat-button-toggle value="">{{ 'roles.filterStatusAll' | transloco }}</mat-button-toggle>
      @for (status of accountStatuses; track status) {
        <mat-button-toggle [value]="status">
          {{ 'roles.accountStatus.' + status | transloco }}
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
      <p class="text-gray-600">{{ 'roles.empty' | transloco }}</p>
    } @else {
      <mat-card>
        <table mat-table [dataSource]="items()" class="w-full">
          <ng-container matColumnDef="email">
            <th mat-header-cell *matHeaderCellDef>{{ 'roles.columnEmail' | transloco }}</th>
            <td mat-cell *matCellDef="let row">{{ row.email }}</td>
          </ng-container>

          <ng-container matColumnDef="name">
            <th mat-header-cell *matHeaderCellDef>{{ 'roles.columnName' | transloco }}</th>
            <td mat-cell *matCellDef="let row">{{ row.name }}</td>
          </ng-container>

          <ng-container matColumnDef="status">
            <th mat-header-cell *matHeaderCellDef>{{ 'roles.columnStatus' | transloco }}</th>
            <td mat-cell *matCellDef="let row">
              {{ 'roles.accountStatus.' + row.status | transloco }}
            </td>
          </ng-container>

          <ng-container matColumnDef="roles">
            <th mat-header-cell *matHeaderCellDef>{{ 'roles.columnRoles' | transloco }}</th>
            <td mat-cell *matCellDef="let row">
              {{ formatRoles(row.roles) }}
            </td>
          </ng-container>

          <ng-container matColumnDef="view">
            <th mat-header-cell *matHeaderCellDef></th>
            <td mat-cell *matCellDef="let row">
              <a mat-button color="primary" [routerLink]="['/people/users', row.id]">
                {{ 'roles.viewLink' | transloco }}
              </a>
            </td>
          </ng-container>

          <tr mat-header-row *matHeaderRowDef="columns"></tr>
          <tr mat-row *matRowDef="let row; columns: columns" [attr.data-user-id]="row.id"></tr>
        </table>
      </mat-card>

      @if (hasMore()) {
        <div class="mt-4">
          <button mat-stroked-button type="button" [disabled]="loadingMore()" (click)="loadMore()">
            {{ 'roles.loadMore' | transloco }}
          </button>
        </div>
      }
    }
  `,
})
export class AdminUsersListComponent {
  private readonly api = inject(AdminUsersApiService);
  private readonly store = inject(AdminUsersStore);
  private readonly destroyRef = inject(DestroyRef);

  readonly columns = COLUMNS;
  readonly roles = USER_ROLES;
  readonly accountStatuses = ACCOUNT_STATUSES;

  readonly items = signal<AdminUser[]>([]);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly errorKey = signal<string | null>(null);
  readonly roleFilter = signal<UserRole | ''>('');
  readonly statusFilter = signal<AccountStatus | ''>('');
  readonly hasMore = signal(false);
  private nextCursor: string | undefined;

  readonly searchForm = new FormGroup({
    q: new FormControl('', { nonNullable: true }),
  });

  constructor() {
    this.fetchFirstPage();
  }

  onRoleFilterChange(value: UserRole | ''): void {
    this.roleFilter.set(value);
    this.fetchFirstPage();
  }

  onStatusFilterChange(value: AccountStatus | ''): void {
    this.statusFilter.set(value);
    this.fetchFirstPage();
  }

  onSearch(): void {
    this.fetchFirstPage();
  }

  formatRoles(roles: readonly UserRole[]): string {
    return roles.length > 0 ? roles.join(', ') : '—';
  }

  loadMore(): void {
    const cursor = this.nextCursor;
    if (!cursor || this.loadingMore() || this.loading()) {
      return;
    }
    this.loadingMore.set(true);
    this.errorKey.set(null);
    this.api
      .getUsers({ ...this.currentFilters(), cursor })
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

  private currentFilters(): { role?: UserRole; status?: AccountStatus; q?: string } {
    const role = this.roleFilter();
    const status = this.statusFilter();
    const q = this.searchForm.controls.q.value.trim();
    return { role: role || undefined, status: status || undefined, q: q || undefined };
  }

  private fetchFirstPage(): void {
    this.loading.set(true);
    this.errorKey.set(null);
    this.items.set([]);
    this.nextCursor = undefined;
    this.hasMore.set(false);
    this.api
      .getUsers(this.currentFilters())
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
