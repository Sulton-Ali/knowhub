import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { type AdminTagRow, type LocaleCode } from '@knowhub/contracts';

import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import { KhDialogService } from '../shared/dialog/kh-dialog.service';
import { PageHeaderComponent } from '../shared/page-header/page-header.component';
import {
  TagFormDialogComponent,
  type TagFormDialogData,
  type TagFormDialogResult,
} from './tag-form-dialog.component';
import { TaxonomyApiService } from './taxonomy-api.service';

type DisplayTagRow = { id: string; slug: string; usageCount: number; displayName: string };

const ERROR_BANNER_CLASS =
  'rounded-[var(--kh-radius-control)] border border-[var(--kh-status-rejected-border)] bg-[var(--kh-status-rejected-bg)] px-3 py-2 text-[var(--kh-text-sm)] text-[var(--kh-status-rejected-text)]';
const BTN_SECONDARY =
  'flex h-[var(--kh-control-height)] items-center justify-center rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] px-4 text-[var(--kh-text-base)] font-medium text-[var(--kh-color-text-2)] disabled:cursor-not-allowed disabled:opacity-60';

/**
 * Tag management — `GET /admin/tags` (flat rows, every locale it has a real translation
 * for — Phase 7 T12b) and `POST`/`PATCH`/`DELETE /admin/tags` (docs/05-API.md § Moderation
 * (admin panel)). Unlike categories, `tags` carries no `is_active` column at all
 * (`04-DATA-MODEL.md` § 2), so there is no "can't see it again" gap for tags.
 *
 * The list's own display name falls back to the row's `slug` when the ADMIN'S OWN UI
 * locale has no translation — display only, never fed back as a value.
 *
 * Create/edit now opens in `TagFormDialogComponent` via `KhDialogService` (Phase 7.5
 * owner feedback 2026-09-13, "create/edit forms should open in a dialog/modal, not under
 * the table") instead of the inline form this page used to render below the table. This
 * page owns only the list and the two dialog-opening calls; the dialog owns its own form
 * state, submit and delete. A `true` close result means the dialog changed the tag
 * catalogue (saved or deleted), so the list reloads; any other result — Cancel or the
 * close button, the only two ways out (`disableClose: true` below means Escape does NOT
 * close it) — leaves the list untouched.
 */
@Component({
  selector: 'app-tags-admin',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, PageHeaderComponent],
  template: `
    <kh-page-header
      [heading]="'taxonomyAdmin.tags.title' | transloco"
      [subtitle]="'taxonomyAdmin.tags.subtitle' | transloco"
    >
      @if (!loading() && !loadErrorKey()) {
        <button khActions type="button" [class]="BTN_SECONDARY" (click)="openCreate()">
          {{ 'taxonomyAdmin.tags.addTag' | transloco }}
        </button>
      }
    </kh-page-header>

    @if (loading()) {
      <div class="flex justify-center py-16">
        <div
          class="h-8 w-8 animate-spin rounded-full border-2 border-[var(--kh-color-border)] border-t-[var(--kh-color-accent)]"
          role="status"
        ></div>
      </div>
    } @else if (loadErrorKey()) {
      <p [class]="ERROR_BANNER_CLASS" role="alert">{{ loadErrorKey()! | transloco }}</p>
    } @else {
      @if (displayTags().length === 0) {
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
              <path d="M2.5 2.5 H9 L17.5 11 L11 17.5 L2.5 9 Z"></path>
              <circle cx="6" cy="6" r="1.2" fill="currentColor" stroke="none"></circle>
            </svg>
          </span>
          <div class="flex flex-col gap-1">
            <p class="text-[var(--kh-text-base)] font-semibold">
              {{ 'taxonomyAdmin.tags.empty' | transloco }}
            </p>
            <p class="text-[var(--kh-text-sm)] text-[var(--kh-color-text-2)]">
              {{ 'taxonomyAdmin.tags.emptyHint' | transloco }}
            </p>
          </div>
        </div>
      } @else {
        <div
          class="overflow-x-auto rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] shadow-[var(--kh-shadow-sm)]"
        >
          <div class="min-w-[560px]">
            <div
              class="grid grid-cols-[2fr_1.5fr_1fr_0.8fr] gap-2 border-b border-[var(--kh-color-border)] bg-[var(--kh-color-page)] px-5 py-[10px] text-[12px] font-medium tracking-[0.04em] text-[var(--kh-color-text-2)] uppercase"
            >
              <div>{{ 'taxonomyAdmin.tags.columnName' | transloco }}</div>
              <div>{{ 'taxonomyAdmin.tags.columnSlug' | transloco }}</div>
              <div>{{ 'taxonomyAdmin.tags.columnUsage' | transloco }}</div>
              <div></div>
            </div>

            @for (row of displayTags(); track row.id) {
              <div
                class="grid grid-cols-[2fr_1.5fr_1fr_0.8fr] items-center gap-2 border-b border-[var(--kh-color-subtle)] px-5 py-[13px] text-[14px] last:border-b-0"
                [attr.data-tag-id]="row.id"
              >
                <div class="truncate font-medium">{{ row.displayName }}</div>
                <div
                  class="truncate text-[13px] text-[var(--kh-color-text-2)]"
                  style="font-family: var(--kh-font-mono)"
                >
                  {{ row.slug }}
                </div>
                <div style="font-family: var(--kh-font-mono)">{{ row.usageCount }}</div>
                <div class="text-right">
                  <button
                    type="button"
                    class="cursor-pointer text-[13px] font-medium text-[var(--kh-color-accent)] hover:text-[var(--kh-color-accent-hover)]"
                    (click)="openEditById(row.id)"
                  >
                    {{ 'taxonomyAdmin.tags.edit' | transloco }}
                  </button>
                </div>
              </div>
            }
          </div>
        </div>
      }
    }
  `,
})
export class TagsAdminComponent {
  private readonly api = inject(TaxonomyApiService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialogService = inject(KhDialogService);

  protected readonly ERROR_BANNER_CLASS = ERROR_BANNER_CLASS;
  protected readonly BTN_SECONDARY = BTN_SECONDARY;

  readonly rows = signal<AdminTagRow[]>([]);
  readonly loading = signal(true);
  readonly loadErrorKey = signal<string | null>(null);

  constructor() {
    this.load();
  }

  displayTags(): DisplayTagRow[] {
    const displayLocale = this.transloco.getActiveLang() as LocaleCode;
    return this.rows().map((row) => ({
      id: row.id,
      slug: row.slug,
      usageCount: row.usageCount,
      displayName: row.translations[displayLocale]?.name ?? row.slug,
    }));
  }

  openCreate(): void {
    this.openDialog({ mode: 'create' });
  }

  openEditById(id: string): void {
    const row = this.rows().find((tag) => tag.id === id);
    if (row) {
      this.openEdit(row);
    }
  }

  openEdit(row: AdminTagRow): void {
    this.openDialog({ mode: 'edit', row });
  }

  private openDialog(data: TagFormDialogData): void {
    const ref = this.dialogService.open<
      TagFormDialogComponent,
      TagFormDialogData,
      TagFormDialogResult
    >(TagFormDialogComponent, { data, disableClose: true, autoFocus: '#tag-slug' });
    ref.closed.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((result) => {
      if (result) {
        this.load();
      }
    });
  }

  private load(): void {
    this.loading.set(true);
    this.loadErrorKey.set(null);
    this.api
      .getAdminTags()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (rows) => {
          this.rows.set(rows);
          this.loading.set(false);
        },
        error: (error: unknown) => {
          this.loadErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
          this.loading.set(false);
        },
      });
  }
}
