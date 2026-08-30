import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { USER_ROLES, type AdminUser, type UserRole } from '@knowhub/contracts';

import { AuthSessionService } from '../auth/auth-session.service';
import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import { AdminUsersApiService } from './admin-users-api.service';
import { AdminUsersStore } from './admin-users-store.service';

/** Safety cap for `searchListPage`'s sequential cursor walk — see `ModerationDetailComponent`. */
const MAX_LIST_SEARCH_PAGES = 200;

type PendingAction = { type: 'grant' | 'revoke'; role: UserRole };

/**
 * Role management for one user: `POST /admin/users/{id}/roles` (grant) and
 * `DELETE /admin/users/{id}/roles?role=` (revoke) — super_admin only
 * (docs/05-API.md § Moderation (admin panel) — Role management). Mirrors
 * `ModerationDetailComponent` (`../moderation`): no single-item read, cache-first with a
 * bounded cursor-page-walk fallback on a cold cache.
 *
 * Every grant/revoke is a two-step confirm (arm, then confirm/cancel) rather than a
 * single click — there is no `MatDialog` precedent anywhere in this app yet
 * (`T11a` did not need one), and an inline armed state is simpler than introducing a new
 * UI pattern for a single screen. Revoking `teacher` shows a standing warning ABOVE the
 * confirm step (not just on click) that it also un-verifies the teacher profile — real
 * API behaviour (docs/05-API.md § Role management: "Revoking `teacher` also un-verifies
 * the teacher profile"), not a UI guess. Revoking the CALLER's own `super_admin` role is
 * disabled client-side with an explanatory hint (`CANNOT_REVOKE_OWN_SUPER_ADMIN`) — a UX
 * courtesy, not the enforcement point; the server still rejects it, and that rejection
 * (plus `CANNOT_REMOVE_LAST_SUPER_ADMIN`) is surfaced translated via `errors.<code>` the
 * same as any other API error here, since the client cannot know in advance whether the
 * target is the platform's last remaining super_admin.
 */
@Component({
  selector: 'app-admin-user-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    RouterLink,
    TranslocoPipe,
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatProgressSpinnerModule,
    MatSelectModule,
  ],
  template: `
    <a routerLink="/people/users" class="mb-4 inline-block text-sm text-gray-600 hover:underline">
      {{ 'roles.backToList' | transloco }}
    </a>

    @if (itemLoading()) {
      <mat-spinner diameter="32" />
    } @else if (item(); as row) {
      <mat-card class="mb-6 p-4">
        <h1 class="mb-3 text-xl font-semibold">{{ row.email }}</h1>
        <dl class="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
          <dt class="text-gray-500">{{ 'roles.detail.name' | transloco }}</dt>
          <dd>{{ row.name }}</dd>
          <dt class="text-gray-500">{{ 'roles.detail.status' | transloco }}</dt>
          <dd>{{ 'roles.accountStatus.' + row.status | transloco }}</dd>
        </dl>
      </mat-card>

      @if (actionErrorKey()) {
        <p
          class="mb-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
          role="alert"
        >
          {{ actionErrorKey()! | transloco }}
        </p>
      }

      <mat-card class="mb-6 p-4">
        <h2 class="mb-3 text-lg font-medium">
          {{ 'roles.detail.currentRolesHeading' | transloco }}
        </h2>
        @if (row.roles.length === 0) {
          <p class="text-sm text-gray-600">{{ 'roles.detail.noRoles' | transloco }}</p>
        }
        <ul class="flex flex-col gap-3">
          @for (role of row.roles; track role) {
            <li
              class="flex flex-col gap-2 border-b pb-3 last:border-b-0 last:pb-0"
              [attr.data-role]="role"
            >
              <div class="flex flex-wrap items-center gap-3">
                <span class="font-medium">{{ 'roles.role.' + role | transloco }}</span>
                @if (isPendingRevoke(role)) {
                  <span class="text-sm text-red-900">{{
                    'roles.detail.confirmRevoke' | transloco
                  }}</span>
                  <button
                    mat-flat-button
                    color="warn"
                    type="button"
                    [disabled]="busy()"
                    (click)="confirmRevoke(row, role)"
                  >
                    {{ 'roles.detail.confirmButton' | transloco }}
                  </button>
                  <button mat-button type="button" [disabled]="busy()" (click)="cancelAction()">
                    {{ 'roles.detail.cancelButton' | transloco }}
                  </button>
                } @else {
                  <button
                    mat-stroked-button
                    color="warn"
                    type="button"
                    data-revoke-button
                    [disabled]="busy() || cannotSelfRevokeSuperAdmin(row, role)"
                    (click)="armRevoke(role)"
                  >
                    {{ 'roles.detail.revoke' | transloco }}
                  </button>
                  @if (cannotSelfRevokeSuperAdmin(row, role)) {
                    <span class="text-sm text-gray-500">
                      {{ 'errors.CANNOT_REVOKE_OWN_SUPER_ADMIN' | transloco }}
                    </span>
                  }
                }
              </div>
              @if (role === 'teacher') {
                <p class="text-xs text-gray-500">
                  {{ 'roles.detail.teacherRevokeWarning' | transloco }}
                </p>
              }
            </li>
          }
        </ul>
      </mat-card>

      <mat-card class="max-w-md p-4">
        <h2 class="mb-3 text-lg font-medium">{{ 'roles.detail.grantHeading' | transloco }}</h2>
        <form
          class="flex flex-wrap items-end gap-3"
          [formGroup]="grantForm"
          (ngSubmit)="armGrant(row)"
        >
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>{{ 'roles.detail.grantLabel' | transloco }}</mat-label>
            <mat-select formControlName="role">
              @for (role of grantableRoles(row); track role) {
                <mat-option [value]="role">{{ 'roles.role.' + role | transloco }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <button
            mat-flat-button
            color="primary"
            type="submit"
            [disabled]="busy() || grantForm.invalid || isPendingGrant()"
          >
            {{ 'roles.detail.grantButton' | transloco }}
          </button>
        </form>

        @if (isPendingGrant()) {
          <div class="mt-3 flex items-center gap-3">
            <span class="text-sm text-red-900">{{ 'roles.detail.confirmGrant' | transloco }}</span>
            <button
              mat-flat-button
              color="primary"
              type="button"
              [disabled]="busy()"
              (click)="confirmGrant(row)"
            >
              {{ 'roles.detail.confirmButton' | transloco }}
            </button>
            <button mat-button type="button" [disabled]="busy()" (click)="cancelAction()">
              {{ 'roles.detail.cancelButton' | transloco }}
            </button>
          </div>
        }
      </mat-card>
    } @else {
      <p class="text-gray-600">{{ 'roles.detail.notFoundInCache' | transloco }}</p>
    }
  `,
})
export class AdminUserDetailComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(AdminUsersApiService);
  private readonly store = inject(AdminUsersStore);
  private readonly auth = inject(AuthSessionService);
  private readonly destroyRef = inject(DestroyRef);

  readonly item = signal<AdminUser | null>(null);
  readonly itemLoading = signal(true);
  readonly busy = signal(false);
  readonly actionErrorKey = signal<string | null>(null);
  readonly pending = signal<PendingAction | null>(null);

  readonly grantForm = new FormGroup({
    role: new FormControl<UserRole | null>(null),
  });

  constructor() {
    this.loadItem();
  }

  grantableRoles(row: AdminUser): readonly UserRole[] {
    return USER_ROLES.filter((role) => !row.roles.includes(role));
  }

  isPendingRevoke(role: UserRole): boolean {
    const pending = this.pending();
    return pending !== null && pending.type === 'revoke' && pending.role === role;
  }

  isPendingGrant(): boolean {
    return this.pending()?.type === 'grant';
  }

  cannotSelfRevokeSuperAdmin(row: AdminUser, role: UserRole): boolean {
    const session = this.auth.session();
    return role === 'super_admin' && session !== null && session.user.id === row.id;
  }

  armRevoke(role: UserRole): void {
    this.actionErrorKey.set(null);
    this.pending.set({ type: 'revoke', role });
  }

  armGrant(row: AdminUser): void {
    const role = this.grantForm.controls.role.value;
    if (!role || row.roles.includes(role)) {
      return;
    }
    this.actionErrorKey.set(null);
    this.pending.set({ type: 'grant', role });
  }

  cancelAction(): void {
    this.pending.set(null);
  }

  confirmRevoke(row: AdminUser, role: UserRole): void {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    this.actionErrorKey.set(null);
    this.api
      .revokeRole(row.id, role)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) => this.onActionDone(updated),
        error: (error: unknown) => this.onActionError(error),
      });
  }

  confirmGrant(row: AdminUser): void {
    const pending = this.pending();
    if (this.busy() || !pending || pending.type !== 'grant') {
      return;
    }
    this.busy.set(true);
    this.actionErrorKey.set(null);
    this.api
      .grantRole(row.id, pending.role)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) => this.onActionDone(updated),
        error: (error: unknown) => this.onActionError(error),
      });
  }

  private onActionDone(updated: AdminUser): void {
    this.store.put([updated]);
    this.item.set(updated);
    this.pending.set(null);
    this.busy.set(false);
    this.grantForm.reset();
  }

  private onActionError(error: unknown): void {
    this.actionErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    this.pending.set(null);
    this.busy.set(false);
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

  /** Sequential cursor walk over `GET /admin/users` — see `ModerationDetailComponent`. */
  private searchListPage(id: string, cursor: string | undefined, pageCount: number): void {
    if (pageCount >= MAX_LIST_SEARCH_PAGES) {
      this.itemLoading.set(false);
      return;
    }
    this.api
      .getUsers({ cursor })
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
