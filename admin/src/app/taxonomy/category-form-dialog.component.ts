import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LOCALE_CODES, type AdminCategoryRow, type LocaleCode } from '@knowhub/contracts';

import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import {
  DialogShellComponent,
  KhDialogFooterDirective,
} from '../shared/dialog/dialog-shell.component';
import { TaxonomyApiService } from './taxonomy-api.service';

type LocaleTranslationGroup = FormGroup<{
  name: FormControl<string>;
  description: FormControl<string>;
}>;

function makeTranslationGroup(): LocaleTranslationGroup {
  return new FormGroup({
    name: new FormControl('', { nonNullable: true }),
    description: new FormControl('', { nonNullable: true }),
  });
}

/**
 * `KhDialogService.open` data for `CategoryFormDialogComponent` — the page
 * (`CategoriesAdminComponent`) is the sole caller and owns computing `parentOptions`
 * (flattened, self/descendants excluded in edit mode — the same exclusion the old inline
 * form's `parentOptions()` method did) since that requires the full tree this dialog never
 * needs to hold. `parentId` is the target parent for BOTH modes: the "Add root"/"Add
 * child" id in create mode, `row.parentId` in edit mode — one source of truth for the
 * parent select's initial value regardless of mode.
 *
 * `armDelete` (edit mode only) lets the table's own "Delete" row action open this same
 * dialog with the two-step delete confirmation already showing, rather than duplicating a
 * second dialog component for delete — the brief allows either "inside the dialog footer"
 * or "a compact confirm dialog", and this is the "inside the dialog footer" option: the
 * table's Delete button is a second entry point into this one dialog, pre-armed, so
 * deleting from the row still only takes one more click (Confirm).
 */
export interface CategoryFormDialogData {
  mode: 'create' | 'edit';
  row?: AdminCategoryRow;
  parentId: string | null;
  parentOptions: { id: string; label: string }[];
  armDelete?: boolean;
}

/** `true` when a save or a delete succeeded — the page reloads its rows on any truthy
 * close result and does nothing on Cancel/backdrop-disabled/no-op close. */
export type CategoryFormDialogResult = boolean;

/** Shared form-field control classes — same as `BadgeFormComponent`'s (`../badges`),
 * moved here from `CategoriesAdminComponent` now that the form itself lives in this
 * dialog. */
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
 * Create/edit category form, opened via `KhDialogService.open` (Phase 7.5 E3, owner
 * feedback 2026-09-13 — "create/edit forms should open in a dialog/modal, not under the
 * content"). Fields and save/delete logic are unchanged from the inline form
 * `CategoriesAdminComponent` used to render below its tree — this is a relocation, not a
 * behaviour change. `disableClose: true` (set by the caller) keeps a stray backdrop click
 * from discarding typed input; the explicit Cancel button and the shell's own close
 * button are still always available.
 */
@Component({
  selector: 'app-category-form-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, TranslocoPipe, DialogShellComponent, KhDialogFooterDirective],
  template: `
    <kh-dialog-shell [heading]="headingKey() | transloco" [closeDisabled]="submitting()">
      @if (formErrorKey()) {
        <p [class]="ERROR_BANNER_CLASS + ' mb-4'" role="alert">
          {{ formErrorKey()! | transloco }}
        </p>
      }

      <form
        id="category-form-dialog-form"
        class="flex flex-col gap-4"
        [formGroup]="form"
        (ngSubmit)="submit()"
      >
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
            @for (option of data.parentOptions; track option.id) {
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
      </form>

      <div khFooter class="flex flex-1 items-center justify-between gap-3">
        <div>
          @if (data.mode === 'edit') {
            @if (deleteArmed()) {
              <div class="flex items-center gap-3">
                <span class="text-[var(--kh-text-sm)] text-[var(--kh-status-rejected-text)]">{{
                  'taxonomyAdmin.categories.confirmDelete' | transloco
                }}</span>
                <button
                  type="button"
                  data-kh-category-delete-confirm
                  [class]="BTN_DANGER_FLAT"
                  [disabled]="submitting()"
                  (click)="confirmDelete()"
                >
                  {{ 'taxonomyAdmin.categories.confirmButton' | transloco }}
                </button>
                <button
                  type="button"
                  data-kh-category-delete-cancel
                  [class]="BTN_SECONDARY"
                  [disabled]="submitting()"
                  (click)="deleteArmed.set(false)"
                >
                  {{ 'taxonomyAdmin.categories.cancelButton' | transloco }}
                </button>
              </div>
            } @else {
              <button
                type="button"
                data-kh-category-delete-arm
                [class]="BTN_DANGER_STROKED"
                [disabled]="submitting()"
                (click)="deleteArmed.set(true)"
              >
                {{ 'taxonomyAdmin.categories.delete' | transloco }}
              </button>
            }
          }
        </div>
        <div class="flex items-center gap-3">
          <button
            type="button"
            data-kh-category-cancel
            [class]="BTN_SECONDARY"
            [disabled]="submitting()"
            (click)="dialogRef.close()"
          >
            {{ 'taxonomyAdmin.categories.cancel' | transloco }}
          </button>
          <button
            type="submit"
            form="category-form-dialog-form"
            data-kh-category-save
            [class]="BTN_PRIMARY"
            [disabled]="submitting()"
          >
            {{ 'taxonomyAdmin.categories.save' | transloco }}
          </button>
        </div>
      </div>
    </kh-dialog-shell>
  `,
})
export class CategoryFormDialogComponent {
  protected readonly dialogRef = inject<DialogRef<CategoryFormDialogResult>>(DialogRef);
  protected readonly data = inject<CategoryFormDialogData>(DIALOG_DATA);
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
  readonly submitting = signal(false);
  readonly formErrorKey = signal<string | null>(null);
  readonly deleteArmed = signal(this.data.armDelete === true);

  readonly form = new FormGroup({
    slug: new FormControl(this.data.row?.slug ?? '', {
      nonNullable: true,
      validators: [Validators.required],
    }),
    parentId: new FormControl<string | null>(this.data.parentId),
    sortOrder: new FormControl<number | null>(this.data.row?.sortOrder ?? null),
    icon: new FormControl(this.data.row?.icon ?? '', { nonNullable: true }),
    isActive: new FormControl(this.data.row?.isActive ?? true, { nonNullable: true }),
    translations: new FormGroup({
      uz: makeTranslationGroup(),
      ru: makeTranslationGroup(),
      en: makeTranslationGroup(),
    }),
  });

  constructor() {
    for (const locale of LOCALE_CODES) {
      const translation = this.data.row?.translations[locale];
      this.translationGroup(locale).setValue({
        name: translation?.name ?? '',
        description: translation?.description ?? '',
      });
    }
  }

  translationGroup(locale: LocaleCode): LocaleTranslationGroup {
    return this.form.controls.translations.controls[locale];
  }

  /** Reacts to `deleteArmed()`, not just `data.armDelete` — arming delete from inside a
   * plain "Edit category" dialog (the danger-stroked button, not the row's pre-armed
   * entry point) switches the heading too, so it always matches what the footer is
   * currently asking the admin to confirm. */
  protected headingKey(): string {
    if (this.data.mode === 'create') {
      return 'taxonomyAdmin.categories.createHeading';
    }
    return this.deleteArmed()
      ? 'taxonomyAdmin.categories.deleteHeading'
      : 'taxonomyAdmin.categories.editHeading';
  }

  submit(): void {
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

    const request =
      this.data.mode === 'edit' && this.data.row
        ? this.api.patchCategory(this.data.row.id, body, activeLocale)
        : this.api.createCategory(body, activeLocale);

    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.submitting.set(false);
        this.dialogRef.close(true);
      },
      error: (error: unknown) => {
        this.submitting.set(false);
        this.formErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
      },
    });
  }

  confirmDelete(): void {
    if (this.submitting() || !this.data.row) {
      return;
    }
    this.submitting.set(true);
    this.formErrorKey.set(null);
    this.api
      .deleteCategory(this.data.row.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.submitting.set(false);
          this.dialogRef.close(true);
        },
        error: (error: unknown) => {
          this.submitting.set(false);
          this.deleteArmed.set(false);
          this.formErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
        },
      });
  }
}
