import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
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
 */
@Component({
  selector: 'app-categories-admin',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    TranslocoPipe,
    CategoryTreeNodeAdminComponent,
    MatButtonModule,
    MatCardModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressSpinnerModule,
    MatSelectModule,
  ],
  template: `
    <header class="mb-6">
      <h1 class="text-2xl font-semibold">{{ 'taxonomyAdmin.categories.title' | transloco }}</h1>
      <p class="text-sm text-gray-600">{{ 'taxonomyAdmin.categories.subtitle' | transloco }}</p>
    </header>

    @if (loading()) {
      <mat-spinner diameter="32" />
    } @else if (loadErrorKey()) {
      <p
        class="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
        role="alert"
      >
        {{ loadErrorKey()! | transloco }}
      </p>
    } @else {
      <div class="mb-6 flex items-center gap-4">
        <button mat-stroked-button type="button" (click)="openCreate(null)">
          {{ 'taxonomyAdmin.categories.addRoot' | transloco }}
        </button>
      </div>

      @if (tree().length === 0) {
        <p class="text-gray-600">{{ 'taxonomyAdmin.categories.empty' | transloco }}</p>
      } @else {
        <mat-card class="p-4">
          <ul class="space-y-2">
            @for (node of tree(); track node.id) {
              <app-category-tree-node-admin
                [node]="node"
                (edit)="openEdit($event)"
                (addChild)="openCreate($event)"
              />
            }
          </ul>
        </mat-card>
      }

      @if (selection(); as sel) {
        <mat-card class="mt-6 max-w-xl p-4">
          <h2 class="mb-3 text-lg font-medium">
            {{
              (sel.editingId
                ? 'taxonomyAdmin.categories.editHeading'
                : 'taxonomyAdmin.categories.createHeading'
              ) | transloco
            }}
          </h2>

          @if (formErrorKey()) {
            <p
              class="mb-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
              role="alert"
            >
              {{ formErrorKey()! | transloco }}
            </p>
          }

          <form class="flex flex-col gap-4" [formGroup]="form" (ngSubmit)="submit(sel)">
            <mat-form-field appearance="outline" subscriptSizing="dynamic">
              <mat-label>{{ 'taxonomyAdmin.categories.slug' | transloco }}</mat-label>
              <input matInput formControlName="slug" />
            </mat-form-field>

            <mat-form-field appearance="outline" subscriptSizing="dynamic">
              <mat-label>{{ 'taxonomyAdmin.categories.parent' | transloco }}</mat-label>
              <mat-select formControlName="parentId">
                <mat-option [value]="null">{{
                  'taxonomyAdmin.categories.parentNone' | transloco
                }}</mat-option>
                @for (option of parentOptions(sel); track option.id) {
                  <mat-option [value]="option.id">{{ option.label }}</mat-option>
                }
              </mat-select>
            </mat-form-field>

            <mat-form-field appearance="outline" subscriptSizing="dynamic">
              <mat-label>{{ 'taxonomyAdmin.categories.sortOrder' | transloco }}</mat-label>
              <input matInput type="number" formControlName="sortOrder" />
            </mat-form-field>

            <mat-form-field appearance="outline" subscriptSizing="dynamic">
              <mat-label>{{ 'taxonomyAdmin.categories.icon' | transloco }}</mat-label>
              <input matInput formControlName="icon" />
            </mat-form-field>

            <div>
              <mat-checkbox formControlName="isActive">
                {{ 'taxonomyAdmin.categories.isActive' | transloco }}
              </mat-checkbox>
              @if (!form.controls.isActive.value) {
                <p class="mt-1 text-xs text-amber-700">
                  {{ 'taxonomyAdmin.categories.deactivateWarning' | transloco }}
                </p>
              }
            </div>

            <p class="text-xs text-gray-500">
              {{ 'taxonomyAdmin.categories.translationsHint' | transloco }}
            </p>

            @for (locale of locales; track locale) {
              <fieldset class="rounded border border-gray-200 p-3">
                <legend class="px-1 text-sm font-medium">
                  {{ 'common.languageSwitcher.' + locale | transloco }}
                </legend>
                <div class="flex flex-col gap-3" [formGroup]="translationGroup(locale)">
                  <mat-form-field appearance="outline" subscriptSizing="dynamic">
                    <mat-label>{{ 'taxonomyAdmin.categories.name' | transloco }}</mat-label>
                    <input matInput formControlName="name" />
                  </mat-form-field>
                  <mat-form-field appearance="outline" subscriptSizing="dynamic">
                    <mat-label>{{ 'taxonomyAdmin.categories.description' | transloco }}</mat-label>
                    <textarea matInput formControlName="description" rows="2"></textarea>
                  </mat-form-field>
                </div>
              </fieldset>
            }

            <div class="flex flex-wrap items-center gap-3">
              <button mat-flat-button color="primary" type="submit" [disabled]="submitting()">
                {{ 'taxonomyAdmin.categories.save' | transloco }}
              </button>
              <button mat-button type="button" [disabled]="submitting()" (click)="cancel()">
                {{ 'taxonomyAdmin.categories.cancel' | transloco }}
              </button>
            </div>
          </form>

          @if (sel.editingId) {
            <div class="mt-6 border-t pt-4">
              @if (deleteArmed()) {
                <div class="flex items-center gap-3">
                  <span class="text-sm text-red-900">{{
                    'taxonomyAdmin.categories.confirmDelete' | transloco
                  }}</span>
                  <button
                    mat-flat-button
                    color="warn"
                    type="button"
                    [disabled]="submitting()"
                    (click)="confirmDelete(sel.editingId)"
                  >
                    {{ 'taxonomyAdmin.categories.confirmButton' | transloco }}
                  </button>
                  <button
                    mat-button
                    type="button"
                    [disabled]="submitting()"
                    (click)="deleteArmed.set(false)"
                  >
                    {{ 'taxonomyAdmin.categories.cancelButton' | transloco }}
                  </button>
                </div>
              } @else {
                <button
                  mat-stroked-button
                  color="warn"
                  type="button"
                  (click)="deleteArmed.set(true)"
                >
                  {{ 'taxonomyAdmin.categories.delete' | transloco }}
                </button>
              }
            </div>
          }
        </mat-card>
      }
    }
  `,
})
export class CategoriesAdminComponent {
  private readonly api = inject(TaxonomyApiService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);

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
