import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTableModule } from '@angular/material/table';
import { RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import type { BadgeDefinition, LocaleCode } from '@knowhub/contracts';

import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import { BadgesApiService } from './badges-api.service';

const COLUMNS = ['name', 'slug', 'kind', 'pointsReward', 'isActive', 'edit'] as const;

/**
 * `GET /admin/badges` — moderator, cursor "load more", **includes inactive badges**
 * (docs/05-API.md § Moderation (admin panel)). Mirrors `ReportsListComponent`
 * (`../reports`) / `AdminUsersListComponent` (`../roles`): browse-and-navigate only —
 * archiving (`PATCH … { isActive: false }`) and delete live on `BadgeFormComponent`
 * (`./badge-form.component.ts`), same posture as `AdminUserDetailComponent`'s grant/
 * revoke actions living on the detail screen, not the list.
 */
@Component({
  selector: 'app-badges-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    MatButtonModule,
    MatCardModule,
    MatProgressSpinnerModule,
    MatTableModule,
  ],
  template: `
    <header class="mb-6 flex flex-wrap items-center justify-between gap-4">
      <div>
        <h1 class="text-2xl font-semibold">{{ 'badgesAdmin.title' | transloco }}</h1>
        <p class="text-sm text-gray-600">{{ 'badgesAdmin.subtitle' | transloco }}</p>
      </div>
      <a mat-stroked-button routerLink="/badges/new">{{ 'badgesAdmin.addBadge' | transloco }}</a>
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
    } @else if (items().length === 0) {
      <p class="text-gray-600">{{ 'badgesAdmin.empty' | transloco }}</p>
    } @else {
      <mat-card>
        <table mat-table [dataSource]="items()" class="w-full">
          <ng-container matColumnDef="name">
            <th mat-header-cell *matHeaderCellDef>{{ 'badgesAdmin.columnName' | transloco }}</th>
            <td mat-cell *matCellDef="let row">{{ row.name }}</td>
          </ng-container>
          <ng-container matColumnDef="slug">
            <th mat-header-cell *matHeaderCellDef>{{ 'badgesAdmin.columnSlug' | transloco }}</th>
            <td mat-cell *matCellDef="let row">{{ row.slug }}</td>
          </ng-container>
          <ng-container matColumnDef="kind">
            <th mat-header-cell *matHeaderCellDef>{{ 'badgesAdmin.columnKind' | transloco }}</th>
            <td mat-cell *matCellDef="let row">{{ 'badgesAdmin.kind.' + row.kind | transloco }}</td>
          </ng-container>
          <ng-container matColumnDef="pointsReward">
            <th mat-header-cell *matHeaderCellDef>{{ 'badgesAdmin.columnPoints' | transloco }}</th>
            <td mat-cell *matCellDef="let row">{{ row.pointsReward }}</td>
          </ng-container>
          <ng-container matColumnDef="isActive">
            <th mat-header-cell *matHeaderCellDef>{{ 'badgesAdmin.columnStatus' | transloco }}</th>
            <td mat-cell *matCellDef="let row">
              {{
                (row.isActive ? 'badgesAdmin.statusActive' : 'badgesAdmin.statusInactive')
                  | transloco
              }}
            </td>
          </ng-container>
          <ng-container matColumnDef="edit">
            <th mat-header-cell *matHeaderCellDef></th>
            <td mat-cell *matCellDef="let row">
              <a mat-button color="primary" [routerLink]="['/badges', row.id]">
                {{ 'badgesAdmin.viewLink' | transloco }}
              </a>
            </td>
          </ng-container>
          <tr mat-header-row *matHeaderRowDef="columns"></tr>
          <tr mat-row *matRowDef="let row; columns: columns" [attr.data-badge-id]="row.id"></tr>
        </table>
      </mat-card>

      @if (hasMore()) {
        <div class="mt-4">
          <button mat-stroked-button type="button" [disabled]="loadingMore()" (click)="loadMore()">
            {{ 'badgesAdmin.loadMore' | transloco }}
          </button>
        </div>
      }
    }
  `,
})
export class BadgesListComponent {
  private readonly api = inject(BadgesApiService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);

  readonly columns = COLUMNS;

  readonly items = signal<BadgeDefinition[]>([]);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly errorKey = signal<string | null>(null);
  readonly hasMore = signal(false);
  private nextCursor: string | undefined;

  constructor() {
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
      .getBadges({ cursor }, this.activeLocale())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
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

  private activeLocale(): LocaleCode {
    return this.transloco.getActiveLang() as LocaleCode;
  }

  private fetchFirstPage(): void {
    this.loading.set(true);
    this.errorKey.set(null);
    this.items.set([]);
    this.nextCursor = undefined;
    this.hasMore.set(false);
    this.api
      .getBadges({}, this.activeLocale())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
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
