import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { USER_ROLES, type AccountStatus, type AdminUser, type UserRole } from '@knowhub/contracts';

import { AuthSessionService } from '../auth/auth-session.service';
import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import { userInitials } from '../shell/user-initials.util';
import { AdminUsersApiService } from './admin-users-api.service';
import { AdminUsersStore } from './admin-users-store.service';

/** Safety cap for `searchListPage`'s sequential cursor walk — see `ModerationDetailComponent`. */
const MAX_LIST_SEARCH_PAGES = 200;

type PendingAction = { type: 'grant' | 'revoke'; role: UserRole };

/** Same tinted-pill chip tokens as `AdminUsersListComponent` — kept local to each
 * component rather than a shared file, since no shared chip util exists on this branch's
 * base yet (see that component's header comment). */
const STATUS_CHIP_BASE =
  'inline-flex items-center rounded-[var(--kh-radius-chip)] border px-2 py-[2px] text-[var(--kh-text-xs)] font-medium';
const STATUS_CHIP_TOKENS: Record<AccountStatus, string> = {
  active:
    'border-[var(--kh-status-published-border)] bg-[var(--kh-status-published-bg)] text-[var(--kh-status-published-text)]',
  suspended:
    'border-[var(--kh-status-draft-border)] bg-[var(--kh-status-draft-bg)] text-[var(--kh-status-draft-text)]',
  deleted:
    'border-[var(--kh-status-rejected-border)] bg-[var(--kh-status-rejected-bg)] text-[var(--kh-status-rejected-text)]',
};

const ROLE_CHIP_BASE =
  'inline-flex items-center rounded-[var(--kh-radius-chip)] px-2 py-[2px] text-[var(--kh-text-xs)] font-medium';
const ROLE_CHIP_TOKENS: Record<UserRole, string> = {
  student: 'bg-[var(--kh-color-subtle)] text-[var(--kh-color-text-2)]',
  teacher: 'bg-[var(--kh-color-accent-subtle)] text-[var(--kh-color-accent-hover)]',
  moderator: 'bg-[#f4f3ff] text-[#5925dc]',
  super_admin: 'bg-[#fdf2fa] text-[#c11574]',
};

const BTN_PRIMARY =
  'flex h-[var(--kh-control-height)] items-center justify-center rounded-[var(--kh-radius-control)] bg-[var(--kh-color-accent)] px-4 text-[var(--kh-text-base)] font-medium text-white hover:bg-[var(--kh-color-accent-hover)] disabled:cursor-not-allowed disabled:opacity-60';
const BTN_SECONDARY =
  'flex h-[var(--kh-control-height)] items-center justify-center rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] px-4 text-[var(--kh-text-base)] font-medium text-[var(--kh-color-text-2)] disabled:cursor-not-allowed disabled:opacity-60';
const BTN_DANGER_STROKED =
  'flex h-8 items-center justify-center rounded-[var(--kh-radius-control)] border border-[var(--kh-status-rejected-border)] bg-[var(--kh-color-surface)] px-3 text-[var(--kh-text-sm)] font-medium text-[var(--kh-status-rejected-text)] hover:bg-[var(--kh-status-rejected-bg)] disabled:cursor-not-allowed disabled:opacity-60';
const BTN_DANGER_FLAT =
  'flex h-8 items-center justify-center rounded-[var(--kh-radius-control)] bg-[var(--kh-status-rejected-text)] px-3 text-[var(--kh-text-sm)] font-medium text-white disabled:cursor-not-allowed disabled:opacity-60';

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
 *
 * Restyle (Phase 7.5 C4, `docs/06-ROADMAP.md`): card/token language and role/status chips
 * copied from `AdminUsersListComponent` and the owner-approved mockup (`AdminUsers.dc.html`
 * — its bottom "grant panel" is illustrative only, per this task's brief; the real
 * header/current-roles/grant-a-role structure, the two-step arm-then-confirm flow, the
 * teacher un-verify warning and the self-revoke block are unchanged). Angular Material is
 * dropped for this page, matching the C3 dashboard's precedent.
 */
@Component({
  selector: 'app-admin-user-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, TranslocoPipe],
  template: `
    <a
      routerLink="/people/users"
      class="mb-4 inline-flex items-center gap-1 text-[var(--kh-text-sm)] font-medium text-[var(--kh-color-text-2)] hover:text-[var(--kh-color-accent)]"
    >
      <span aria-hidden="true">←</span> {{ 'roles.backToList' | transloco }}
    </a>

    @if (itemLoading()) {
      <div class="flex justify-center py-16">
        <div
          class="h-8 w-8 animate-spin rounded-full border-2 border-[var(--kh-color-border)] border-t-[var(--kh-color-accent)]"
          role="status"
        ></div>
      </div>
    } @else if (item(); as row) {
      <div
        class="mb-5 flex items-center gap-4 rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] p-5 shadow-[var(--kh-shadow-sm)]"
      >
        <span
          class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--kh-color-accent-avatar-bg)] text-[var(--kh-text-base)] font-semibold text-[var(--kh-color-accent-hover)]"
        >
          {{ userInitials(row.name) }}
        </span>
        <div class="flex min-w-0 flex-col gap-1">
          <h1 class="text-[var(--kh-text-lg)] font-semibold break-words">{{ row.email }}</h1>
          <div
            class="flex flex-wrap items-center gap-3 text-[var(--kh-text-sm)] text-[var(--kh-color-text-2)]"
          >
            <span>{{ row.name }}</span>
            <span [class]="statusChipClass(row.status)">
              {{ 'roles.accountStatus.' + row.status | transloco }}
            </span>
          </div>
        </div>
      </div>

      @if (actionErrorKey()) {
        <p
          class="mb-5 rounded-[var(--kh-radius-control)] border border-[var(--kh-status-rejected-border)] bg-[var(--kh-status-rejected-bg)] px-3 py-2 text-[var(--kh-text-sm)] text-[var(--kh-status-rejected-text)]"
          role="alert"
        >
          {{ actionErrorKey()! | transloco }}
        </p>
      }

      <div
        class="mb-5 rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] p-5 shadow-[var(--kh-shadow-sm)]"
      >
        <h2 class="mb-4 text-[var(--kh-text-md)] font-semibold">
          {{ 'roles.detail.currentRolesHeading' | transloco }}
        </h2>
        @if (row.roles.length === 0) {
          <p class="text-[var(--kh-text-sm)] text-[var(--kh-color-text-2)]">
            {{ 'roles.detail.noRoles' | transloco }}
          </p>
        }
        <ul class="flex flex-col gap-4">
          @for (role of row.roles; track role) {
            <li
              class="flex flex-col gap-2 border-b border-[var(--kh-color-border)] pb-4 last:border-b-0 last:pb-0"
              [attr.data-role]="role"
            >
              <div class="flex flex-wrap items-center gap-3">
                <span [class]="roleChipClass(role)">{{ 'roles.role.' + role | transloco }}</span>
                @if (isPendingRevoke(role)) {
                  <span class="text-[var(--kh-text-sm)] text-[var(--kh-status-rejected-text)]">
                    {{ 'roles.detail.confirmRevoke' | transloco }}
                  </span>
                  <button
                    type="button"
                    [class]="btnDangerFlat"
                    [disabled]="busy()"
                    (click)="confirmRevoke(row, role)"
                  >
                    {{ 'roles.detail.confirmButton' | transloco }}
                  </button>
                  <button
                    type="button"
                    [class]="btnSecondary"
                    [disabled]="busy()"
                    (click)="cancelAction()"
                  >
                    {{ 'roles.detail.cancelButton' | transloco }}
                  </button>
                } @else {
                  <button
                    type="button"
                    data-revoke-button
                    [class]="btnDangerStroked"
                    [disabled]="busy() || cannotSelfRevokeSuperAdmin(row, role)"
                    (click)="armRevoke(role)"
                  >
                    {{ 'roles.detail.revoke' | transloco }}
                  </button>
                  @if (cannotSelfRevokeSuperAdmin(row, role)) {
                    <span class="text-[var(--kh-text-sm)] text-[var(--kh-color-text-3)]">
                      {{ 'errors.CANNOT_REVOKE_OWN_SUPER_ADMIN' | transloco }}
                    </span>
                  }
                }
              </div>
              @if (role === 'teacher') {
                <p
                  class="rounded-[var(--kh-radius-control)] border border-[var(--kh-status-in-review-border)] bg-[var(--kh-status-in-review-bg)] px-3 py-2 text-[var(--kh-text-xs)] text-[var(--kh-status-in-review-text)]"
                >
                  {{ 'roles.detail.teacherRevokeWarning' | transloco }}
                </p>
              }
            </li>
          }
        </ul>
      </div>

      <div
        class="max-w-md rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] p-5 shadow-[var(--kh-shadow-sm)]"
      >
        <h2 class="mb-4 text-[var(--kh-text-md)] font-semibold">
          {{ 'roles.detail.grantHeading' | transloco }}
        </h2>
        <form
          class="flex flex-wrap items-end gap-3"
          [formGroup]="grantForm"
          (ngSubmit)="armGrant(row)"
        >
          <div class="flex flex-col gap-1">
            <label
              for="grant-role"
              class="text-[var(--kh-text-xs)] font-medium text-[var(--kh-color-text-2)]"
            >
              {{ 'roles.detail.grantLabel' | transloco }}
            </label>
            <select
              id="grant-role"
              formControlName="role"
              class="h-[var(--kh-control-height)] w-[150px] rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] px-3 text-[var(--kh-text-base)] text-[var(--kh-color-ink)]"
            >
              <option [ngValue]="null" disabled>
                {{ 'roles.detail.grantPlaceholder' | transloco }}
              </option>
              @for (role of grantableRoles(row); track role) {
                <option [ngValue]="role">{{ 'roles.role.' + role | transloco }}</option>
              }
            </select>
          </div>
          <button
            type="submit"
            [class]="btnPrimary"
            [disabled]="busy() || grantForm.invalid || isPendingGrant()"
          >
            {{ 'roles.detail.grantButton' | transloco }}
          </button>
        </form>

        @if (isPendingGrant()) {
          <div class="mt-4 flex items-center gap-3">
            <span class="text-[var(--kh-text-sm)] text-[var(--kh-status-rejected-text)]">
              {{ 'roles.detail.confirmGrant' | transloco }}
            </span>
            <button
              type="button"
              [class]="btnPrimary"
              [disabled]="busy()"
              (click)="confirmGrant(row)"
            >
              {{ 'roles.detail.confirmButton' | transloco }}
            </button>
            <button
              type="button"
              [class]="btnSecondary"
              [disabled]="busy()"
              (click)="cancelAction()"
            >
              {{ 'roles.detail.cancelButton' | transloco }}
            </button>
          </div>
        }
      </div>
    } @else {
      <p class="text-[var(--kh-color-text-2)]">{{ 'roles.detail.notFoundInCache' | transloco }}</p>
    }
  `,
})
export class AdminUserDetailComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(AdminUsersApiService);
  private readonly store = inject(AdminUsersStore);
  private readonly auth = inject(AuthSessionService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly userInitials = userInitials;
  protected readonly btnPrimary = BTN_PRIMARY;
  protected readonly btnSecondary = BTN_SECONDARY;
  protected readonly btnDangerStroked = BTN_DANGER_STROKED;
  protected readonly btnDangerFlat = BTN_DANGER_FLAT;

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

  statusChipClass(status: AccountStatus): string {
    return `${STATUS_CHIP_BASE} ${STATUS_CHIP_TOKENS[status]}`;
  }

  roleChipClass(role: UserRole): string {
    return `${ROLE_CHIP_BASE} ${ROLE_CHIP_TOKENS[role]}`;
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
