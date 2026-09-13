import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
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
import { userInitials } from '../shell/user-initials.util';
import { AdminUsersApiService } from './admin-users-api.service';
import { AdminUsersStore } from './admin-users-store.service';

/** Segmented-tab pill — shared base for both filter rows, active state adds the white
 * "raised" pill (AdminUsers.dc.html § filter rows). */
const TAB_BASE = 'rounded-[7px] px-3 py-[5px] text-[var(--kh-text-sm)] font-medium';
const TAB_ACTIVE =
  'bg-[var(--kh-color-surface)] text-[var(--kh-color-ink)] shadow-[var(--kh-shadow-sm)]';
const TAB_INACTIVE = 'text-[var(--kh-color-text-2)]';

/** Tinted-pill chip base, shared by the account-status and role chips — same architecture
 * as the C1 status-chip tokens (border + tint + text), just a smaller, borderless variant
 * for roles since AdminUsers.dc.html draws role chips without a border. */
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
/** Teacher/student reuse existing `--kh-*` tokens; moderator/super_admin are one-off hexes
 * lifted verbatim from AdminUsers.dc.html — nothing in tokens.css covers a role palette
 * yet, and this restyle's scope is this feature, not extending the shared token file. */
const ROLE_CHIP_TOKENS: Record<UserRole, string> = {
  student: 'bg-[var(--kh-color-subtle)] text-[var(--kh-color-text-2)]',
  teacher: 'bg-[var(--kh-color-accent-subtle)] text-[var(--kh-color-accent-hover)]',
  moderator: 'bg-[#f4f3ff] text-[#5925dc]',
  super_admin: 'bg-[#fdf2fa] text-[#c11574]',
};

/**
 * `GET /admin/users` — super_admin only. Optional `role`/`status`/`q` filters
 * (`packages/contracts/src/admin.ts` flags these as a reasonable-but-unpinned reading of
 * "an admin user-management screen"), cursor "load more" pagination. Mirrors
 * `ModerationQueueComponent` (`../moderation`).
 *
 * Restyle (Phase 7.5 C4, `docs/06-ROADMAP.md`): layout, tokens and chip palette are copied
 * from the owner-approved mockup (`AdminUsers.dc.html`), following the C3 dashboard's
 * precedent of dropping Angular Material for this page in favour of plain elements styled
 * with `--kh-*` custom properties. Search/filter handlers, cursor pagination and the row
 * data are unchanged — this is a pure restyle.
 */
@Component({
  selector: 'app-admin-users-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, TranslocoPipe],
  template: `
    <header class="mb-5 flex flex-wrap items-end justify-between gap-4">
      <div class="flex flex-col gap-1">
        <div class="flex items-center gap-[10px]">
          <h1 class="text-[var(--kh-text-xl)] font-semibold tracking-[-0.01em]">
            {{ 'roles.title' | transloco }}
          </h1>
          <span
            class="rounded-[var(--kh-radius-chip)] border border-[#d9d6fe] bg-[#f4f3ff] px-[10px] py-[3px] text-[var(--kh-text-xs)] font-medium text-[#5925dc]"
          >
            {{ 'roles.superAdminChip' | transloco }}
          </span>
        </div>
        <p class="text-[var(--kh-text-sm)] text-[var(--kh-color-text-2)]">
          {{ 'roles.subtitle' | transloco }}
        </p>
      </div>

      <form class="w-full sm:w-auto" [formGroup]="searchForm" (ngSubmit)="onSearch()">
        <label class="sr-only" for="roles-search">{{ 'roles.searchLabel' | transloco }}</label>
        <div
          class="flex h-[var(--kh-control-height)] w-full items-center gap-2 rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] px-3 sm:w-[280px]"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            class="shrink-0 text-[var(--kh-color-text-3)]"
            aria-hidden="true"
          >
            <circle cx="7" cy="7" r="4.5"></circle>
            <path d="M10.5 10.5 L14 14"></path>
          </svg>
          <input
            id="roles-search"
            type="search"
            formControlName="q"
            [placeholder]="'roles.searchLabel' | transloco"
            class="w-full border-0 bg-transparent text-[var(--kh-text-base)] text-[var(--kh-color-ink)] outline-none placeholder:text-[var(--kh-color-text-3)]"
          />
        </div>
      </form>
    </header>

    <div class="mb-4 flex flex-wrap items-center gap-4">
      <div
        class="flex flex-wrap gap-1 rounded-[9px] bg-[var(--kh-color-subtle)] p-[3px]"
        role="group"
        aria-label="role filter"
      >
        <button
          type="button"
          [class]="tabClass(roleFilter() === '')"
          [attr.aria-pressed]="roleFilter() === ''"
          (click)="onRoleFilterChange('')"
        >
          {{ 'roles.filterAll' | transloco }}
        </button>
        @for (role of roles; track role) {
          <button
            type="button"
            [class]="tabClass(roleFilter() === role)"
            [attr.aria-pressed]="roleFilter() === role"
            (click)="onRoleFilterChange(role)"
          >
            {{ 'roles.role.' + role | transloco }}
          </button>
        }
      </div>

      <div
        class="flex flex-wrap gap-1 rounded-[9px] bg-[var(--kh-color-subtle)] p-[3px]"
        role="group"
        aria-label="account status filter"
      >
        <button
          type="button"
          [class]="tabClass(statusFilter() === '')"
          [attr.aria-pressed]="statusFilter() === ''"
          (click)="onStatusFilterChange('')"
        >
          {{ 'roles.filterStatusAll' | transloco }}
        </button>
        @for (status of accountStatuses; track status) {
          <button
            type="button"
            [class]="tabClass(statusFilter() === status)"
            [attr.aria-pressed]="statusFilter() === status"
            (click)="onStatusFilterChange(status)"
          >
            {{ 'roles.accountStatus.' + status | transloco }}
          </button>
        }
      </div>
    </div>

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
    } @else if (items().length === 0) {
      <p class="text-[var(--kh-text-sm)] text-[var(--kh-color-text-2)]">
        {{ 'roles.empty' | transloco }}
      </p>
    } @else {
      <div
        class="overflow-hidden rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] shadow-[var(--kh-shadow-sm)]"
      >
        <div class="overflow-x-auto" data-table-scroll>
          <div class="min-w-[700px]">
            <div
              class="grid grid-cols-[2.4fr_1.8fr_1fr_1.8fr_1fr] border-b border-[var(--kh-color-border)] bg-[var(--kh-color-page)] px-5 py-[10px] text-[11px] font-medium tracking-[0.04em] text-[var(--kh-color-text-2)] uppercase"
            >
              <div>{{ 'roles.columnEmail' | transloco }}</div>
              <div>{{ 'roles.columnName' | transloco }}</div>
              <div>{{ 'roles.columnStatus' | transloco }}</div>
              <div>{{ 'roles.columnRoles' | transloco }}</div>
              <div class="text-right">{{ 'roles.columnManage' | transloco }}</div>
            </div>

            @for (row of items(); track row.id) {
              <div
                class="grid grid-cols-[2.4fr_1.8fr_1fr_1.8fr_1fr] items-center border-b border-[var(--kh-color-border)] px-5 py-3 text-[var(--kh-text-base)] last:border-b-0"
                [attr.data-user-id]="row.id"
              >
                <div class="flex min-w-0 items-center gap-[10px]">
                  <span
                    class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--kh-color-accent-avatar-bg)] text-[11px] font-semibold text-[var(--kh-color-accent-hover)]"
                  >
                    {{ userInitials(row.name) }}
                  </span>
                  <span
                    class="min-w-0 break-words text-[var(--kh-text-sm)] [font-family:var(--kh-font-mono)]"
                    >{{ row.email }}</span
                  >
                </div>
                <div>{{ row.name }}</div>
                <div>
                  <span [class]="statusChipClass(row.status)">
                    {{ 'roles.accountStatus.' + row.status | transloco }}
                  </span>
                </div>
                <div class="flex flex-wrap gap-[6px]">
                  @if (row.roles.length === 0) {
                    <span class="text-[var(--kh-color-text-3)]">—</span>
                  } @else {
                    @for (role of row.roles; track role) {
                      <span [class]="roleChipClass(role)">{{
                        'roles.role.' + role | transloco
                      }}</span>
                    }
                  }
                </div>
                <div class="text-right">
                  <a
                    [routerLink]="['/people/users', row.id]"
                    class="text-[var(--kh-text-sm)] font-medium text-[var(--kh-color-accent)] hover:text-[var(--kh-color-accent-hover)]"
                  >
                    {{ 'roles.viewLink' | transloco }}
                  </a>
                </div>
              </div>
            }
          </div>
        </div>

        @if (hasMore()) {
          <div class="flex justify-center border-t border-[var(--kh-color-border)] p-3">
            <button
              type="button"
              class="flex h-8 items-center rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] px-[14px] text-[var(--kh-text-sm)] font-medium text-[var(--kh-color-text-2)] disabled:cursor-not-allowed disabled:opacity-60"
              [disabled]="loadingMore()"
              (click)="loadMore()"
            >
              {{ 'roles.loadMore' | transloco }}
            </button>
          </div>
        }
      </div>
    }
  `,
})
export class AdminUsersListComponent {
  private readonly api = inject(AdminUsersApiService);
  private readonly store = inject(AdminUsersStore);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly userInitials = userInitials;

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

  tabClass(active: boolean): string {
    return `${TAB_BASE} ${active ? TAB_ACTIVE : TAB_INACTIVE}`;
  }

  statusChipClass(status: AccountStatus): string {
    return `${STATUS_CHIP_BASE} ${STATUS_CHIP_TOKENS[status]}`;
  }

  roleChipClass(role: UserRole): string {
    return `${ROLE_CHIP_BASE} ${ROLE_CHIP_TOKENS[role]}`;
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
