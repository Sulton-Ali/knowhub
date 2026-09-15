import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import type { BadgeDefinition, LocaleCode } from '@knowhub/contracts';

import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import { BTN_PRIMARY, BTN_SECONDARY } from '../shared/buttons';
import { KhDialogService } from '../shared/dialog/kh-dialog.service';
import { PageHeaderComponent } from '../shared/page-header/page-header.component';
import {
  BadgeFormDialogComponent,
  type BadgeFormDialogData,
  type BadgeFormDialogResult,
} from './badge-form-dialog.component';
import { BadgesApiService } from './badges-api.service';

const STATUS_CHIP_BASE =
  'inline-flex w-fit items-center rounded-[var(--kh-radius-chip)] border px-2 py-[2px] text-[12px] font-medium';
const STATUS_CHIP_ACTIVE =
  'border-[var(--kh-status-published-border)] bg-[var(--kh-status-published-bg)] text-[var(--kh-status-published-text)]';
const STATUS_CHIP_INACTIVE =
  'border-[var(--kh-status-draft-border)] bg-[var(--kh-status-draft-bg)] text-[var(--kh-status-draft-text)]';

/**
 * `GET /admin/badges` — moderator, cursor "load more", **includes inactive badges**
 * (docs/05-API.md § Moderation (admin panel)). Mirrors `ReportsListComponent`
 * (`../reports`) / `AdminUsersListComponent` (`../roles`): browse-and-navigate only —
 * archiving (`PATCH … { isActive: false }`) and delete live on `BadgeFormDialogComponent`
 * (`./badge-form-dialog.component.ts`), same posture as `AdminUserDetailComponent`'s
 * grant/revoke actions living on the detail screen, not the list.
 *
 * Create/edit now opens in `BadgeFormDialogComponent` via `KhDialogService` (Phase 7.5
 * F4, owner finding 2026-09-13 — "create and edit of badge are separate pages now; make
 * them dialogs because other create/edit actions are dialogs") instead of the routed
 * `/badges/new` and `/badges/:id` pages this list used to link to — both routes are
 * removed with this change. This list owns only the table and the two dialog-opening
 * calls; the dialog owns its own form state, load-for-edit, submit and delete. A `true`
 * close result means the dialog changed the badge catalogue (saved or deleted), so the
 * list reloads; any other result — Cancel or the close button, the only two ways out
 * (`disableClose: true` below means Escape does NOT close it) — leaves the list untouched.
 *
 * Restyled to the design system (Phase 7.5 C5, `docs/06-ROADMAP.md`) — header with a
 * primary "Add badge" action, a card-wrapped table with an active/inactive status chip,
 * and a real empty state (icon + heading + hint), mirroring `ModerationQueueComponent`'s
 * layout. Angular Material is dropped, same posture as every other C2–C4 restyle. Data
 * fetching and cursor pagination are unchanged.
 */
@Component({
  selector: 'app-badges-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, PageHeaderComponent],
  template: `
    <kh-page-header
      [heading]="'badgesAdmin.title' | transloco"
      [subtitle]="'badgesAdmin.subtitle' | transloco"
    >
      <button khActions type="button" [class]="BTN_PRIMARY" (click)="openCreate()">
        {{ 'badgesAdmin.addBadge' | transloco }}
      </button>
    </kh-page-header>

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
      <div
        class="flex flex-col items-center gap-3 rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] px-6 py-16 text-center"
      >
        <span
          class="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--kh-color-subtle)] text-[var(--kh-color-text-3)]"
        >
          <svg
            width="22"
            height="22"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            aria-hidden="true"
          >
            <circle cx="10" cy="8" r="5"></circle>
            <path d="M7.3 12.5 L6 17.5 L10 15 L14 17.5 L12.7 12.5"></path>
          </svg>
        </span>
        <div class="flex flex-col gap-1">
          <p class="text-[var(--kh-text-base)] font-semibold">
            {{ 'badgesAdmin.empty' | transloco }}
          </p>
          <p class="text-[var(--kh-text-sm)] text-[var(--kh-color-text-2)]">
            {{ 'badgesAdmin.emptyHint' | transloco }}
          </p>
        </div>
      </div>
    } @else {
      <div
        class="overflow-hidden rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] shadow-[var(--kh-shadow-sm)]"
      >
        <div class="overflow-x-auto" data-table-scroll>
          <div class="min-w-[700px]">
            <div
              class="grid grid-cols-[2fr_1.2fr_1fr_0.8fr_1fr_0.8fr] gap-2 border-b border-[var(--kh-color-border)] bg-[var(--kh-color-page)] px-5 py-[10px] text-[12px] font-medium tracking-[0.04em] text-[var(--kh-color-text-2)] uppercase"
            >
              <div>{{ 'badgesAdmin.columnName' | transloco }}</div>
              <div>{{ 'badgesAdmin.columnSlug' | transloco }}</div>
              <div>{{ 'badgesAdmin.columnKind' | transloco }}</div>
              <div>{{ 'badgesAdmin.columnPoints' | transloco }}</div>
              <div>{{ 'badgesAdmin.columnStatus' | transloco }}</div>
              <div></div>
            </div>

            @for (row of items(); track row.id) {
              <div
                class="grid grid-cols-[2fr_1.2fr_1fr_0.8fr_1fr_0.8fr] items-center gap-2 border-b border-[var(--kh-color-subtle)] px-5 py-[13px] text-[14px] last:border-b-0"
                [attr.data-badge-id]="row.id"
              >
                <div class="truncate font-medium">{{ row.name }}</div>
                <div
                  class="truncate text-[13px] text-[var(--kh-color-text-2)]"
                  style="font-family: var(--kh-font-mono)"
                >
                  {{ row.slug }}
                </div>
                <div class="text-[var(--kh-color-text-2)]">
                  {{ 'badgesAdmin.kind.' + row.kind | transloco }}
                </div>
                <div style="font-family: var(--kh-font-mono)">{{ row.pointsReward }}</div>
                <div>
                  <span [class]="statusChipClass(row.isActive)">
                    {{
                      (row.isActive ? 'badgesAdmin.statusActive' : 'badgesAdmin.statusInactive')
                        | transloco
                    }}
                  </span>
                </div>
                <div class="flex items-center justify-end gap-2">
                  <button type="button" [class]="BTN_SECONDARY" (click)="openEdit(row)">
                    {{ 'badgesAdmin.viewLink' | transloco }}
                  </button>
                </div>
              </div>
            }
          </div>
        </div>

        @if (hasMore()) {
          <div class="flex justify-center border-t border-[var(--kh-color-subtle)] p-3">
            <button
              type="button"
              [class]="BTN_SECONDARY"
              [disabled]="loadingMore()"
              (click)="loadMore()"
            >
              {{ 'badgesAdmin.loadMore' | transloco }}
            </button>
          </div>
        }
      </div>
    }
  `,
})
export class BadgesListComponent {
  private readonly api = inject(BadgesApiService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialogService = inject(KhDialogService);

  protected readonly BTN_PRIMARY = BTN_PRIMARY;
  protected readonly BTN_SECONDARY = BTN_SECONDARY;

  readonly items = signal<BadgeDefinition[]>([]);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly errorKey = signal<string | null>(null);
  readonly hasMore = signal(false);
  private nextCursor: string | undefined;

  constructor() {
    this.fetchFirstPage();
  }

  protected statusChipClass(isActive: boolean): string {
    return `${STATUS_CHIP_BASE} ${isActive ? STATUS_CHIP_ACTIVE : STATUS_CHIP_INACTIVE}`;
  }

  openCreate(): void {
    this.openDialog({ mode: 'create' });
  }

  openEdit(badge: BadgeDefinition): void {
    this.openDialog({ mode: 'edit', badge });
  }

  private openDialog(data: BadgeFormDialogData): void {
    const ref = this.dialogService.open<
      BadgeFormDialogComponent,
      BadgeFormDialogData,
      BadgeFormDialogResult
    >(BadgeFormDialogComponent, { data, disableClose: true });
    ref.closed.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((result) => {
      if (result) {
        this.fetchFirstPage();
      }
    });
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
