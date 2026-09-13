import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LOCALE_CODES, type AdminCategoryRow, type LocaleCode } from '@knowhub/contracts';

import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import { KhDialogService } from '../shared/dialog/kh-dialog.service';
import { PageHeaderComponent } from '../shared/page-header/page-header.component';
import {
  CategoryFormDialogComponent,
  type CategoryFormDialogData,
} from './category-form-dialog.component';
import { TaxonomyApiService } from './taxonomy-api.service';

/** One `option.id`/`label` pair for the form dialog's parent `<select>` — `label` is
 * indented (`'— '.repeat(depth)`) same as the old inline form's own `parentOptions()`. */
type ParentOption = { id: string; label: string };

/**
 * Orders the flat `GET /admin/categories` rows depth-first (parent immediately followed
 * by its own children, each level sorted by `sortOrder`/`slug` — matching
 * `TaxonomyRepository.listAllCategories`'s own ordering) for BOTH the table's display
 * order and the form dialog's indented parent options. Operates directly on the flat
 * `AdminCategoryRow[]` — no intermediate nested-tree type is needed since every row
 * already carries its own `depth`.
 */
function flattenDepthFirst(
  rows: readonly AdminCategoryRow[],
  parentId: string | null = null,
): AdminCategoryRow[] {
  const children = rows
    .filter((row) => row.parentId === parentId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.slug.localeCompare(b.slug));
  const out: AdminCategoryRow[] = [];
  for (const row of children) {
    out.push(row);
    out.push(...flattenDepthFirst(rows, row.id));
  }
  return out;
}

function collectDescendantIds(
  rows: readonly AdminCategoryRow[],
  id: string,
  out: Set<string>,
): void {
  for (const row of rows) {
    if (row.parentId === id) {
      out.add(row.id);
      collectDescendantIds(rows, row.id, out);
    }
  }
}

/** Parent options for the form dialog, in depth-first order, excluding `excludeId` and
 * all of its descendants (a category can never become its own descendant's child) — same
 * exclusion rule the old inline form's `parentOptions()` method enforced. */
function computeParentOptions(
  rows: readonly AdminCategoryRow[],
  displayLocale: LocaleCode,
  excludeId: string | null,
): ParentOption[] {
  const ordered = flattenDepthFirst(rows);
  const options = ordered.map((row) => ({
    id: row.id,
    label: `${'— '.repeat(row.depth)}${row.translations[displayLocale]?.name ?? row.slug}`,
  }));
  if (!excludeId) {
    return options;
  }
  const excluded = new Set<string>([excludeId]);
  collectDescendantIds(rows, excludeId, excluded);
  return options.filter((option) => !excluded.has(option.id));
}

const STATUS_CHIP_BASE =
  'inline-flex w-fit items-center rounded-[var(--kh-radius-chip)] border px-2 py-[2px] text-[12px] font-medium';
const STATUS_CHIP_ACTIVE =
  'border-[var(--kh-status-published-border)] bg-[var(--kh-status-published-bg)] text-[var(--kh-status-published-text)]';
const STATUS_CHIP_INACTIVE =
  'border-[var(--kh-status-draft-border)] bg-[var(--kh-status-draft-bg)] text-[var(--kh-status-draft-text)]';

const TRANSLATION_CHIP_BASE =
  'inline-flex h-5 w-7 items-center justify-center rounded-[var(--kh-radius-chip)] text-[10px] font-semibold uppercase';
const TRANSLATION_CHIP_FILLED =
  'border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-subtle)] text-[var(--kh-color-ink)]';
const TRANSLATION_CHIP_MUTED =
  'border border-dashed border-[var(--kh-color-border)] text-[var(--kh-color-text-3)]';

const ACTION_LINK_CLASS =
  'cursor-pointer text-[var(--kh-text-sm)] font-medium text-[var(--kh-color-accent)] hover:text-[var(--kh-color-accent-hover)]';
const ACTION_LINK_DANGER_CLASS =
  'cursor-pointer text-[var(--kh-text-sm)] font-medium text-[var(--kh-status-rejected-text)] hover:opacity-80';

const BTN_SECONDARY =
  'flex h-[var(--kh-control-height)] items-center justify-center rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] px-4 text-[var(--kh-text-base)] font-medium text-[var(--kh-color-text-2)] disabled:cursor-not-allowed disabled:opacity-60';

const ERROR_BANNER_CLASS =
  'rounded-[var(--kh-radius-control)] border border-[var(--kh-status-rejected-border)] bg-[var(--kh-status-rejected-bg)] px-3 py-2 text-[var(--kh-text-sm)] text-[var(--kh-status-rejected-text)]';

/**
 * Category table — `GET /admin/categories` (flat rows, every locale's translation map,
 * includes inactive categories — Phase 7 T12) plus `POST`/`PATCH`/`DELETE
 * /admin/categories` (docs/05-API.md § Moderation (admin panel)), the writes now living in
 * `CategoryFormDialogComponent` (Phase 7.5 E3, owner feedback 2026-09-13 — "category data
 * is showing very awful, make it a table" / "create/edit forms should open in a
 * dialog/modal, not under the content").
 *
 * Replaced the recursive `CategoryTreeNodeAdminComponent` tree with a flat table, ordered
 * depth-first (`flattenDepthFirst`) with each row indented by its own `depth` and a
 * subtle tree marker — same information the tree conveyed (parent/child nesting), read
 * far more easily as scanaable rows. The old tree-node component had no other consumer
 * and is deleted with this change.
 */
@Component({
  selector: 'app-categories-admin',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, PageHeaderComponent],
  template: `
    <kh-page-header
      [heading]="'taxonomyAdmin.categories.title' | transloco"
      [subtitle]="'taxonomyAdmin.categories.subtitle' | transloco"
    >
      @if (!loading() && !loadErrorKey()) {
        <button khActions type="button" [class]="BTN_SECONDARY" (click)="openCreate(null)">
          {{ 'taxonomyAdmin.categories.addRoot' | transloco }}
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
    } @else if (tableRows().length === 0) {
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
            <path d="M2.5 6 H8 L9.5 8 H17.5 V15.5 H2.5 Z"></path>
          </svg>
        </span>
        <div class="flex flex-col gap-1">
          <p class="text-[var(--kh-text-base)] font-semibold">
            {{ 'taxonomyAdmin.categories.empty' | transloco }}
          </p>
          <p class="text-[var(--kh-text-sm)] text-[var(--kh-color-text-2)]">
            {{ 'taxonomyAdmin.categories.emptyHint' | transloco }}
          </p>
        </div>
      </div>
    } @else {
      <div
        class="overflow-hidden rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] shadow-[var(--kh-shadow-sm)]"
      >
        <div class="overflow-x-auto">
          <div class="min-w-[860px]">
            <div
              class="grid grid-cols-[2.2fr_1fr_1fr_0.7fr_0.9fr_1.4fr] gap-2 border-b border-[var(--kh-color-border)] bg-[var(--kh-color-page)] px-5 py-[10px] text-[12px] font-medium tracking-[0.04em] text-[var(--kh-color-text-2)] uppercase"
            >
              <div>{{ 'taxonomyAdmin.categories.columnName' | transloco }}</div>
              <div>{{ 'taxonomyAdmin.categories.columnSlug' | transloco }}</div>
              <div>{{ 'taxonomyAdmin.categories.columnTranslations' | transloco }}</div>
              <div>{{ 'taxonomyAdmin.categories.columnSortOrder' | transloco }}</div>
              <div>{{ 'taxonomyAdmin.categories.columnStatus' | transloco }}</div>
              <div class="text-right">
                {{ 'taxonomyAdmin.categories.columnActions' | transloco }}
              </div>
            </div>

            @for (row of tableRows(); track row.id) {
              <div
                class="grid grid-cols-[2.2fr_1fr_1fr_0.7fr_0.9fr_1.4fr] items-center gap-2 border-b border-[var(--kh-color-subtle)] px-5 py-[13px] text-[14px] last:border-b-0 hover:bg-[var(--kh-color-page)]"
                [attr.data-category-id]="row.id"
                [attr.data-depth]="row.depth"
              >
                <div
                  class="flex min-w-0 items-center gap-1"
                  [style.paddingLeft.px]="row.depth * 20"
                >
                  @if (row.depth > 0) {
                    <span class="text-[var(--kh-color-text-3)]" aria-hidden="true">└</span>
                  }
                  <span class="truncate font-medium">{{ displayName(row) }}</span>
                  @if (row.depth > 0) {
                    <span class="sr-only">{{
                      'taxonomyAdmin.categories.childOf' | transloco: { parent: parentName(row) }
                    }}</span>
                  }
                </div>
                <div
                  class="truncate text-[13px] text-[var(--kh-color-text-2)]"
                  style="font-family: var(--kh-font-mono)"
                >
                  {{ row.slug }}
                </div>
                <div class="flex gap-1">
                  @for (locale of locales; track locale) {
                    <span
                      [class]="
                        TRANSLATION_CHIP_BASE +
                        ' ' +
                        (row.translations[locale]?.name
                          ? TRANSLATION_CHIP_FILLED
                          : TRANSLATION_CHIP_MUTED)
                      "
                      [attr.title]="row.translations[locale]?.name ?? null"
                    >
                      {{ locale }}
                    </span>
                  }
                </div>
                <div style="font-family: var(--kh-font-mono)">{{ row.sortOrder }}</div>
                <div>
                  <span [class]="statusChipClass(row.isActive)">
                    {{
                      (row.isActive
                        ? 'taxonomyAdmin.categories.statusActive'
                        : 'taxonomyAdmin.categories.statusInactive'
                      ) | transloco
                    }}
                  </span>
                </div>
                <div class="flex flex-wrap items-center justify-end gap-3">
                  <button
                    type="button"
                    data-kh-category-edit
                    [class]="ACTION_LINK_CLASS"
                    (click)="openEdit(row)"
                  >
                    {{ 'taxonomyAdmin.categories.edit' | transloco }}
                  </button>
                  @if (row.depth < 2) {
                    <button
                      type="button"
                      data-kh-category-add-child
                      [class]="ACTION_LINK_CLASS"
                      (click)="openCreate(row.id)"
                    >
                      {{ 'taxonomyAdmin.categories.addChild' | transloco }}
                    </button>
                  }
                  <button
                    type="button"
                    data-kh-category-delete
                    [class]="ACTION_LINK_DANGER_CLASS"
                    (click)="openDelete(row)"
                  >
                    {{ 'taxonomyAdmin.categories.delete' | transloco }}
                  </button>
                </div>
              </div>
            }
          </div>
        </div>
      </div>
    }
  `,
})
export class CategoriesAdminComponent {
  private readonly api = inject(TaxonomyApiService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialogService = inject(KhDialogService);

  protected readonly BTN_SECONDARY = BTN_SECONDARY;
  protected readonly ERROR_BANNER_CLASS = ERROR_BANNER_CLASS;
  protected readonly TRANSLATION_CHIP_BASE = TRANSLATION_CHIP_BASE;
  protected readonly TRANSLATION_CHIP_FILLED = TRANSLATION_CHIP_FILLED;
  protected readonly TRANSLATION_CHIP_MUTED = TRANSLATION_CHIP_MUTED;
  protected readonly ACTION_LINK_CLASS = ACTION_LINK_CLASS;
  protected readonly ACTION_LINK_DANGER_CLASS = ACTION_LINK_DANGER_CLASS;

  readonly locales = LOCALE_CODES;

  readonly rows = signal<AdminCategoryRow[]>([]);
  readonly tableRows = computed(() => flattenDepthFirst(this.rows()));
  readonly loading = signal(true);
  readonly loadErrorKey = signal<string | null>(null);

  constructor() {
    this.load();
  }

  protected statusChipClass(isActive: boolean): string {
    return `${STATUS_CHIP_BASE} ${isActive ? STATUS_CHIP_ACTIVE : STATUS_CHIP_INACTIVE}`;
  }

  protected displayName(row: AdminCategoryRow): string {
    return row.translations[this.activeLocale()]?.name ?? row.slug;
  }

  /** The immediate parent's own display name, for the sr-only "Subcategory of {{parent}}"
   * hint on non-root rows (MINOR 5, Phase 7.5 E3 review) — a screen reader announces each
   * row's name in isolation, with no visual nesting to convey the hierarchy the tree used
   * to carry, so this reads it out explicitly instead. Falls back to an empty string for a
   * row whose `parentId` doesn't resolve to any loaded row — cannot happen for a real
   * `GET /admin/categories` response, but `tableRows()` itself already treats such an
   * orphan defensively (it simply never appears there; see `flattenDepthFirst`). */
  protected parentName(row: AdminCategoryRow): string {
    const parent = this.rows().find((candidate) => candidate.id === row.parentId);
    return parent ? this.displayName(parent) : '';
  }

  openCreate(parentId: string | null): void {
    this.openDialog({
      mode: 'create',
      parentId,
      parentOptions: computeParentOptions(this.rows(), this.activeLocale(), null),
    });
  }

  openEdit(row: AdminCategoryRow): void {
    this.openDialog({
      mode: 'edit',
      row,
      parentId: row.parentId,
      parentOptions: computeParentOptions(this.rows(), this.activeLocale(), row.id),
    });
  }

  openDelete(row: AdminCategoryRow): void {
    this.openDialog({
      mode: 'edit',
      row,
      parentId: row.parentId,
      parentOptions: computeParentOptions(this.rows(), this.activeLocale(), row.id),
      armDelete: true,
    });
  }

  private openDialog(data: CategoryFormDialogData): void {
    const ref = this.dialogService.open<
      CategoryFormDialogComponent,
      CategoryFormDialogData,
      boolean
    >(CategoryFormDialogComponent, { data, disableClose: true });
    ref.closed.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((changed) => {
      if (changed) {
        this.load();
      }
    });
  }

  private activeLocale(): LocaleCode {
    return this.transloco.getActiveLang() as LocaleCode;
  }

  private load(): void {
    this.loading.set(true);
    this.loadErrorKey.set(null);
    this.api
      .getAdminCategories()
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
