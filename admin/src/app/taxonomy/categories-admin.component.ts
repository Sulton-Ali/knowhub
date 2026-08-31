import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LOCALE_CODES, type AdminCategoryRow, type LocaleCode } from '@knowhub/contracts';

import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import {
  CategoryTreeNodeAdminComponent,
  type AdminCategoryNode,
  type CategoryEditEvent,
} from './category-tree-node-admin.component';
import { TaxonomyApiService } from './taxonomy-api.service';

type LocaleTranslationGroup = FormGroup<{
  name: FormControl<string>;
  description: FormControl<string>;
}>;

type Selection = { parentId: string | null; editingId: string | null };

function makeTranslationGroup(): LocaleTranslationGroup {
  return new FormGroup({
    name: new FormControl('', { nonNullable: true }),
    description: new FormControl('', { nonNullable: true }),
  });
}

/** Builds a nested tree, in `sortOrder`/`slug` order (matching `GET /admin/categories`'s
 * own flat ordering — `TaxonomyRepository.listAllCategories`), from the flat
 * `AdminCategoryRow[]` the endpoint returns, resolving each node's `displayName` from
 * `translations[displayLocale]` — falling back to the row's `slug` for DISPLAY ONLY when
 * that locale has no translation (never fabricating cross-locale text, and never fed back
 * into an edit form — see `TaxonomyApiService`'s header comment). */
function buildCategoryTree(
  rows: readonly AdminCategoryRow[],
  displayLocale: LocaleCode,
  parentId: string | null = null,
): AdminCategoryNode[] {
  return rows
    .filter((row) => row.parentId === parentId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.slug.localeCompare(b.slug))
    .map((row) => ({
      id: row.id,
      parentId: row.parentId,
      slug: row.slug,
      depth: row.depth,
      sortOrder: row.sortOrder,
      icon: row.icon,
      isActive: row.isActive,
      translations: row.translations,
      displayName: row.translations[displayLocale]?.name ?? row.slug,
      children: buildCategoryTree(rows, displayLocale, row.id),
    }));
}

function findNodeById(
  nodes: readonly AdminCategoryNode[],
  id: string,
): AdminCategoryNode | undefined {
  for (const node of nodes) {
    if (node.id === id) {
      return node;
    }
    const found = findNodeById(node.children, id);
    if (found) {
      return found;
    }
  }
  return undefined;
}

function flattenTree(
  nodes: readonly AdminCategoryNode[],
  depth = 0,
): { id: string; label: string; depth: number }[] {
  const out: { id: string; label: string; depth: number }[] = [];
  for (const node of nodes) {
    out.push({ id: node.id, label: `${'— '.repeat(depth)}${node.displayName}`, depth });
    out.push(...flattenTree(node.children, depth + 1));
  }
  return out;
}

function collectDescendantIds(node: AdminCategoryNode, out: Set<string>): void {
  for (const child of node.children) {
    out.add(child.id);
    collectDescendantIds(child, out);
  }
}

/** Shared form-field control classes — same as `BadgeFormComponent`'s (`../badges`). */
const LABEL_CLASS = 'text-[var(--kh-text-xs)] font-medium text-[var(--kh-color-text-2)]';
const INPUT_CLASS =
  'h-[var(--kh-control-height)] w-full rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] px-3 text-[var(--kh-text-base)] text-[var(--kh-color-ink)] placeholder:text-[var(--kh-color-text-3)]';
const TEXTAREA_CLASS =
  'min-h-[72px] w-full resize-y rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] px-3 py-[10px] text-[var(--kh-text-base)] text-[var(--kh-color-ink)]';
const SELECT_CLASS = INPUT_CLASS;
const ERROR_BANNER_CLASS =
  'rounded-[var(--kh-radius-control)] border border-[var(--kh-status-rejected-border)] bg-[var(--kh-status-rejected-bg)] px-3 py-2 text-[var(--kh-text-sm)] text-[var(--kh-status-rejected-text)]';
const WARNING_TEXT_CLASS = 'mt-1 text-[var(--kh-text-xs)] text-[var(--kh-status-in-review-text)]';
const HINT_TEXT_CLASS = 'text-[var(--kh-text-xs)] text-[var(--kh-color-text-3)]';
const BTN_PRIMARY =
  'flex h-[var(--kh-control-height)] items-center justify-center rounded-[var(--kh-radius-control)] bg-[var(--kh-color-accent)] px-4 text-[var(--kh-text-base)] font-medium text-white hover:bg-[var(--kh-color-accent-hover)] disabled:cursor-not-allowed disabled:opacity-60';
const BTN_SECONDARY =
  'flex h-[var(--kh-control-height)] items-center justify-center rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] px-4 text-[var(--kh-text-base)] font-medium text-[var(--kh-color-text-2)] disabled:cursor-not-allowed disabled:opacity-60';
const BTN_DANGER_STROKED =
  'flex h-8 items-center justify-center rounded-[var(--kh-radius-control)] border border-[var(--kh-status-rejected-border)] bg-[var(--kh-color-surface)] px-3 text-[var(--kh-text-sm)] font-medium text-[var(--kh-status-rejected-text)] hover:bg-[var(--kh-status-rejected-bg)] disabled:cursor-not-allowed disabled:opacity-60';
const BTN_DANGER_FLAT =
  'flex h-8 items-center justify-center rounded-[var(--kh-radius-control)] bg-[var(--kh-status-rejected-text)] px-3 text-[var(--kh-text-sm)] font-medium text-white disabled:cursor-not-allowed disabled:opacity-60';

/**
 * Category tree management — `GET /admin/categories` (flat rows, every locale's
 * translation map, includes inactive categories — Phase 7 T12) plus `POST`/`PATCH`/
 * `DELETE /admin/categories` (docs/05-API.md § Moderation (admin panel)).
 *
 * Prefilling the edit form's `translations` reads straight off the selected node's own
 * `translations` map (`TaxonomyApiService.getAdminCategories`) — a locale absent from
 * that map means no real translation exists yet, so its fields start EMPTY, never
 * borrowed from another locale (Phase 7 T11c fix pass; `TaxonomyApiService`'s header
 * comment has the full "fallback resurrection" writeup this fixes).
 *
 * Restyled to the design system (Phase 7.5 C5, `docs/06-ROADMAP.md`) — card-wrapped tree,
 * plain form controls and a real empty state (icon + heading + hint) when the tree has no
 * categories at all. Angular Material is dropped, same posture as every other C2–C4
 * restyle. Tree building, form logic and API calls are unchanged — this is a pure restyle.
 */
@Component({
  selector: 'app-categories-admin',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, TranslocoPipe, CategoryTreeNodeAdminComponent],
  template: `
    <header class="mb-5 flex flex-col gap-1">
      <h1 class="text-[var(--kh-text-xl)] font-semibold tracking-[-0.01em]">
        {{ 'taxonomyAdmin.categories.title' | transloco }}
      </h1>
      <p class="text-[var(--kh-text-sm)] text-[var(--kh-color-text-2)]">
        {{ 'taxonomyAdmin.categories.subtitle' | transloco }}
      </p>
    </header>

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
      <div class="mb-5 flex items-center gap-4">
        <button type="button" [class]="BTN_SECONDARY" (click)="openCreate(null)">
          {{ 'taxonomyAdmin.categories.addRoot' | transloco }}
        </button>
      </div>

      @if (tree().length === 0) {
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
          class="rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] p-5 shadow-[var(--kh-shadow-sm)]"
        >
          <ul class="flex flex-col gap-2">
            @for (node of tree(); track node.id) {
              <app-category-tree-node-admin
                [node]="node"
                (edit)="openEdit($event)"
                (addChild)="openCreate($event)"
              />
            }
          </ul>
        </div>
      }

      @if (selection(); as sel) {
        <div
          class="mt-6 max-w-xl rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] p-5 shadow-[var(--kh-shadow-sm)]"
        >
          <h2 class="mb-4 text-[var(--kh-text-md)] font-semibold">
            {{
              (sel.editingId
                ? 'taxonomyAdmin.categories.editHeading'
                : 'taxonomyAdmin.categories.createHeading'
              ) | transloco
            }}
          </h2>

          @if (formErrorKey()) {
            <p [class]="ERROR_BANNER_CLASS + ' mb-4'" role="alert">
              {{ formErrorKey()! | transloco }}
            </p>
          }

          <form class="flex flex-col gap-4" [formGroup]="form" (ngSubmit)="submit(sel)">
            <div class="flex flex-col gap-1">
              <label for="category-slug" [class]="LABEL_CLASS">{{
                'taxonomyAdmin.categories.slug' | transloco
              }}</label>
              <input id="category-slug" type="text" formControlName="slug" [class]="INPUT_CLASS" />
            </div>

            <div class="flex flex-col gap-1">
              <label for="category-parent" [class]="LABEL_CLASS">{{
                'taxonomyAdmin.categories.parent' | transloco
              }}</label>
              <select id="category-parent" formControlName="parentId" [class]="SELECT_CLASS">
                <option [ngValue]="null">
                  {{ 'taxonomyAdmin.categories.parentNone' | transloco }}
                </option>
                @for (option of parentOptions(sel); track option.id) {
                  <option [ngValue]="option.id">{{ option.label }}</option>
                }
              </select>
            </div>

            <div class="flex flex-col gap-1">
              <label for="category-sort-order" [class]="LABEL_CLASS">{{
                'taxonomyAdmin.categories.sortOrder' | transloco
              }}</label>
              <input
                id="category-sort-order"
                type="number"
                formControlName="sortOrder"
                [class]="INPUT_CLASS"
              />
            </div>

            <div class="flex flex-col gap-1">
              <label for="category-icon" [class]="LABEL_CLASS">{{
                'taxonomyAdmin.categories.icon' | transloco
              }}</label>
              <input id="category-icon" type="text" formControlName="icon" [class]="INPUT_CLASS" />
            </div>

            <div>
              <label class="flex items-center gap-2 text-[var(--kh-text-base)]">
                <input type="checkbox" formControlName="isActive" class="h-4 w-4" />
                {{ 'taxonomyAdmin.categories.isActive' | transloco }}
              </label>
              @if (!form.controls.isActive.value) {
                <p [class]="WARNING_TEXT_CLASS">
                  {{ 'taxonomyAdmin.categories.deactivateWarning' | transloco }}
                </p>
              }
            </div>

            <p [class]="HINT_TEXT_CLASS">
              {{ 'taxonomyAdmin.categories.translationsHint' | transloco }}
            </p>

            @for (locale of locales; track locale) {
              <fieldset
                class="rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border)] p-3"
              >
                <legend class="px-1 text-[var(--kh-text-sm)] font-medium">
                  {{ 'common.languageSwitcher.' + locale | transloco }}
                </legend>
                <div class="flex flex-col gap-3" [formGroup]="translationGroup(locale)">
                  <div class="flex flex-col gap-1">
                    <label [for]="'category-name-' + locale" [class]="LABEL_CLASS">{{
                      'taxonomyAdmin.categories.name' | transloco
                    }}</label>
                    <input
                      [id]="'category-name-' + locale"
                      type="text"
                      formControlName="name"
                      [class]="INPUT_CLASS"
                    />
                  </div>
                  <div class="flex flex-col gap-1">
                    <label [for]="'category-description-' + locale" [class]="LABEL_CLASS">{{
                      'taxonomyAdmin.categories.description' | transloco
                    }}</label>
                    <textarea
                      [id]="'category-description-' + locale"
                      formControlName="description"
                      rows="2"
                      [class]="TEXTAREA_CLASS"
                    ></textarea>
                  </div>
                </div>
              </fieldset>
            }

            <div class="flex flex-wrap items-center gap-3">
              <button type="submit" [class]="BTN_PRIMARY" [disabled]="submitting()">
                {{ 'taxonomyAdmin.categories.save' | transloco }}
              </button>
              <button
                type="button"
                [class]="BTN_SECONDARY"
                [disabled]="submitting()"
                (click)="cancel()"
              >
                {{ 'taxonomyAdmin.categories.cancel' | transloco }}
              </button>
            </div>
          </form>

          @if (sel.editingId) {
            <div class="mt-6 border-t border-[var(--kh-color-border)] pt-4">
              @if (deleteArmed()) {
                <div class="flex items-center gap-3">
                  <span class="text-[var(--kh-text-sm)] text-[var(--kh-status-rejected-text)]">{{
                    'taxonomyAdmin.categories.confirmDelete' | transloco
                  }}</span>
                  <button
                    type="button"
                    [class]="BTN_DANGER_FLAT"
                    [disabled]="submitting()"
                    (click)="confirmDelete(sel.editingId)"
                  >
                    {{ 'taxonomyAdmin.categories.confirmButton' | transloco }}
                  </button>
                  <button
                    type="button"
                    [class]="BTN_SECONDARY"
                    [disabled]="submitting()"
                    (click)="deleteArmed.set(false)"
                  >
                    {{ 'taxonomyAdmin.categories.cancelButton' | transloco }}
                  </button>
                </div>
              } @else {
                <button type="button" [class]="BTN_DANGER_STROKED" (click)="deleteArmed.set(true)">
                  {{ 'taxonomyAdmin.categories.delete' | transloco }}
                </button>
              }
            </div>
          }
        </div>
      }
    }
  `,
})
export class CategoriesAdminComponent {
  private readonly api = inject(TaxonomyApiService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly LABEL_CLASS = LABEL_CLASS;
  protected readonly INPUT_CLASS = INPUT_CLASS;
  protected readonly TEXTAREA_CLASS = TEXTAREA_CLASS;
  protected readonly SELECT_CLASS = SELECT_CLASS;
  protected readonly ERROR_BANNER_CLASS = ERROR_BANNER_CLASS;
  protected readonly WARNING_TEXT_CLASS = WARNING_TEXT_CLASS;
  protected readonly HINT_TEXT_CLASS = HINT_TEXT_CLASS;
  protected readonly BTN_PRIMARY = BTN_PRIMARY;
  protected readonly BTN_SECONDARY = BTN_SECONDARY;
  protected readonly BTN_DANGER_STROKED = BTN_DANGER_STROKED;
  protected readonly BTN_DANGER_FLAT = BTN_DANGER_FLAT;

  readonly locales = LOCALE_CODES;

  readonly rows = signal<AdminCategoryRow[]>([]);
  readonly tree = signal<AdminCategoryNode[]>([]);
  readonly loading = signal(true);
  readonly loadErrorKey = signal<string | null>(null);

  readonly selection = signal<Selection | null>(null);
  readonly submitting = signal(false);
  readonly formErrorKey = signal<string | null>(null);
  readonly deleteArmed = signal(false);

  readonly form = new FormGroup({
    slug: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    parentId: new FormControl<string | null>(null),
    sortOrder: new FormControl<number | null>(null),
    icon: new FormControl('', { nonNullable: true }),
    isActive: new FormControl(true, { nonNullable: true }),
    translations: new FormGroup({
      uz: makeTranslationGroup(),
      ru: makeTranslationGroup(),
      en: makeTranslationGroup(),
    }),
  });

  constructor() {
    this.load();
  }

  translationGroup(locale: LocaleCode): LocaleTranslationGroup {
    return this.form.controls.translations.controls[locale];
  }

  parentOptions(sel: Selection): { id: string; label: string }[] {
    const options = flattenTree(this.tree());
    if (!sel.editingId) {
      return options;
    }
    const editing = findNodeById(this.tree(), sel.editingId);
    const excluded = new Set<string>([sel.editingId]);
    if (editing) {
      collectDescendantIds(editing, excluded);
    }
    return options.filter((option) => !excluded.has(option.id));
  }

  openCreate(parentId: string | null): void {
    this.formErrorKey.set(null);
    this.deleteArmed.set(false);
    this.form.reset({
      slug: '',
      parentId,
      sortOrder: null,
      icon: '',
      isActive: true,
    });
    for (const locale of LOCALE_CODES) {
      this.translationGroup(locale).reset({ name: '', description: '' });
    }
    this.selection.set({ parentId, editingId: null });
  }

  openEdit(event: CategoryEditEvent): void {
    this.formErrorKey.set(null);
    this.deleteArmed.set(false);
    this.form.reset({
      slug: event.node.slug,
      parentId: event.parentId,
      sortOrder: event.node.sortOrder,
      icon: event.node.icon ?? '',
      isActive: event.node.isActive,
    });
    for (const locale of LOCALE_CODES) {
      const translation = event.node.translations[locale];
      this.translationGroup(locale).reset({
        name: translation?.name ?? '',
        description: translation?.description ?? '',
      });
    }
    this.selection.set({ parentId: event.parentId, editingId: event.node.id });
  }

  cancel(): void {
    this.selection.set(null);
    this.formErrorKey.set(null);
    this.deleteArmed.set(false);
  }

  submit(sel: Selection): void {
    if (this.submitting()) {
      return;
    }
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const raw = this.form.getRawValue();
    const translations: Partial<Record<LocaleCode, { name: string; description?: string }>> = {};
    for (const locale of LOCALE_CODES) {
      const group = raw.translations[locale];
      const name = group.name.trim();
      if (name.length > 0) {
        const description = group.description.trim();
        translations[locale] = description.length > 0 ? { name, description } : { name };
      }
    }

    const activeLocale = this.transloco.getActiveLang() as LocaleCode;
    this.submitting.set(true);
    this.formErrorKey.set(null);

    const body = {
      parentId: raw.parentId,
      slug: raw.slug,
      sortOrder: raw.sortOrder ?? undefined,
      icon: raw.icon.trim().length > 0 ? raw.icon.trim() : undefined,
      isActive: raw.isActive,
      translations,
    };

    const request = sel.editingId
      ? this.api.patchCategory(sel.editingId, body, activeLocale)
      : this.api.createCategory(body, activeLocale);

    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.submitting.set(false);
        this.selection.set(null);
        this.load();
      },
      error: (error: unknown) => {
        this.submitting.set(false);
        this.formErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
      },
    });
  }

  confirmDelete(id: string): void {
    if (this.submitting()) {
      return;
    }
    this.submitting.set(true);
    this.formErrorKey.set(null);
    this.api
      .deleteCategory(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.submitting.set(false);
          this.deleteArmed.set(false);
          this.selection.set(null);
          this.load();
        },
        error: (error: unknown) => {
          this.submitting.set(false);
          this.deleteArmed.set(false);
          this.formErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
        },
      });
  }

  private load(): void {
    this.loading.set(true);
    this.loadErrorKey.set(null);
    const displayLocale = this.transloco.getActiveLang() as LocaleCode;
    this.api
      .getAdminCategories()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (rows) => {
          this.rows.set(rows);
          this.tree.set(buildCategoryTree(rows, displayLocale));
          this.loading.set(false);
        },
        error: (error: unknown) => {
          this.loadErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
          this.loading.set(false);
        },
      });
  }
}
