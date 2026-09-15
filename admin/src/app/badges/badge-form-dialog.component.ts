import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import {
  BADGE_KINDS,
  LOCALE_CODES,
  type AdminCategoryRow,
  type BadgeDefinition,
  type BadgeKind,
  type BadgeRule,
  type CreateBadgeRequest,
  type LocaleCode,
} from '@knowhub/contracts';
import { forkJoin, Observable, of, switchMap } from 'rxjs';

import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import { BTN_DANGER, BTN_DANGER_STROKED, BTN_PRIMARY, BTN_SECONDARY } from '../shared/buttons';
import {
  DialogShellComponent,
  KhDialogFooterDirective,
} from '../shared/dialog/dialog-shell.component';
import { TaxonomyApiService } from '../taxonomy/taxonomy-api.service';
import { BadgesApiService } from './badges-api.service';

const MAX_BADGE_SEARCH_PAGES = 200;
const RULE_TYPES = [
  'tests_passed',
  'total_points',
  'perfect_score',
  'tests_passed_in_category',
] as const;
type RuleType = (typeof RULE_TYPES)[number] | '';

type TranslationGroup = FormGroup<{ name: FormControl<string>; description: FormControl<string> }>;

function makeTranslationGroup(): TranslationGroup {
  return new FormGroup({
    name: new FormControl('', { nonNullable: true }),
    description: new FormControl('', { nonNullable: true }),
  });
}

function ruleTypeOf(rule: BadgeRule | null): RuleType {
  return rule?.type ?? '';
}

/** Flat `{id, label}` options for the `tests_passed_in_category` rule's category select,
 * built from `GET /admin/categories`'s flat, all-locales `AdminCategoryRow[]` — indented
 * by the row's own `depth` (0..2). This is a display-only label (falls back to `slug`
 * when the admin's active locale has no translation), never fed back into a save. */
function flattenCategories(
  rows: readonly AdminCategoryRow[],
  locale: LocaleCode,
): { id: string; label: string }[] {
  return rows.map((row) => ({
    id: row.id,
    label: `${'— '.repeat(row.depth)}${row.translations[locale]?.name ?? row.slug}`,
  }));
}

/** `KhDialogService.open`'s `data` — a discriminated union, same shape as
 * `TagFormDialogData` (`../taxonomy/tag-form-dialog.component`). `'edit'` carries the
 * `BadgeDefinition` row `BadgesListComponent` already has in memory (one locale resolved,
 * same as `AdminTagRow`'s display row) purely to know WHICH badge to load — this dialog
 * still redoes the bounded, all-locales walk itself on open (`loadForEdit`), since a
 * single list row never carries every locale's translation (see the class doc comment). */
export type BadgeFormDialogData = { mode: 'create' } | { mode: 'edit'; badge: BadgeDefinition };

/** `true` when a save or a delete succeeded — the opener reloads its list on any truthy
 * close result. Cancel and the shell's own close button are the only two ways to close
 * with no result (`disableClose: true` on the opener's `KhDialogService.open` call means
 * Escape does NOT close this dialog). */
export type BadgeFormDialogResult = true | undefined;

/** Shared form-field control classes — same constants `BadgeFormComponent` used to
 * duplicate at its own file (this component replaces it), matching
 * `CategoryFormDialogComponent`'s/`TagFormDialogComponent`'s own per-file duplication of
 * the same set. */
const LABEL_CLASS = 'text-[var(--kh-text-xs)] font-medium text-[var(--kh-color-text-2)]';
const INPUT_CLASS =
  'h-[var(--kh-control-height)] w-full rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] px-3 text-[var(--kh-text-base)] text-[var(--kh-color-ink)] placeholder:text-[var(--kh-color-text-3)]';
const TEXTAREA_CLASS =
  'min-h-[72px] w-full resize-y rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] px-3 py-[10px] text-[var(--kh-text-base)] text-[var(--kh-color-ink)]';
const SELECT_CLASS = INPUT_CLASS;
const FIELD_ERROR_CLASS = 'text-[var(--kh-text-xs)] text-[var(--kh-status-rejected-text)]';
const ERROR_BANNER_CLASS =
  'rounded-[var(--kh-radius-control)] border border-[var(--kh-status-rejected-border)] bg-[var(--kh-status-rejected-bg)] px-3 py-2 text-[var(--kh-text-sm)] text-[var(--kh-status-rejected-text)]';

/**
 * Create/edit form for a single badge, opened via `KhDialogService.open` from
 * `BadgesListComponent` — Phase 7.5 F4, owner finding 2026-09-13 ("create and edit of
 * badge are separate pages now; make them dialogs because other create/edit actions are
 * dialogs"). Replaces `BadgeFormComponent` (`/badges/new`, `/badges/:id`), which is
 * deleted with this change. Fields, validators and the `POST`/`PATCH`/`DELETE
 * /admin/badges` calls (docs/05-API.md § Moderation (admin panel)) are unchanged — this
 * is a relocation, not a behaviour change, EXCEPT that a successful save now always
 * closes the dialog (`dialogRef.close(true)`) in both modes, matching
 * `CategoryFormDialogComponent`/`TagFormDialogComponent` — the old page's "stay open,
 * show a 'Saved.' banner" behaviour for edit-mode saves doesn't fit a dialog: closing is
 * the confirmation.
 *
 * There is still no `GET /admin/badges/{id}` single-item read, and `GET /admin/badges`
 * still resolves each row to ONE locale — so edit mode still walks the cursor-paginated
 * list up to `MAX_BADGE_SEARCH_PAGES` pages, once per locale, in parallel
 * (`searchBadgePage`/`loadForEdit`), now done INSIDE the dialog on open rather than by a
 * routed page, with its own loading/error/not-found states gating the form and footer
 * (`ready()`) until it resolves. The fallback-resurrection guard in `applyBadge` — a
 * locale's `name`/`description` is only trusted when `translationFallback === false` AND
 * `locale` matches the one requested — is unchanged (Phase 7 T11c fix pass).
 *
 * `iconMediaId` is still a raw UUID text field (no media picker yet); `ruleCategoryId`
 * (for `tests_passed_in_category`) still uses a `<select>` fed by
 * `TaxonomyApiService.getAdminCategories`, only required — and `rule` only ever sent —
 * while `kind === 'automatic'`, with the same "switching back to manual nulls the rule
 * regardless of stale hidden controls" behaviour.
 *
 * Delete (edit mode only) is the same two-step arm/confirm as
 * `TagFormDialogComponent`/`CategoryFormDialogComponent`, living in the dialog's
 * `[khFooter]` row: arming moves focus to Confirm and announces the warning via
 * `role="alert"`. Save/Cancel/Delete carry `data-kh-badge-*` hooks, same pattern as
 * `CategoryFormDialogComponent`'s `data-kh-category-*`.
 *
 * `autoFocus` is left at the `KhDialogService` default (`'first-tabbable'`) rather than a
 * field selector like `TagFormDialogComponent`'s `#tag-slug` — edit mode renders a
 * loading spinner first (the async locale walk), so a fixed field selector would resolve
 * to nothing at open time in that mode; `'first-tabbable'` works in both modes without a
 * mode-dependent opener.
 */
@Component({
  selector: 'app-badge-form-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, TranslocoPipe, DialogShellComponent, KhDialogFooterDirective],
  template: `
    <kh-dialog-shell
      [heading]="
        (data.mode === 'edit' ? 'badgesAdmin.form.editHeading' : 'badgesAdmin.form.createHeading')
          | transloco
      "
      [closeDisabled]="submitting()"
    >
      @if (data.mode === 'edit' && loading()) {
        <div class="flex justify-center py-16">
          <div
            class="h-8 w-8 animate-spin rounded-full border-2 border-[var(--kh-color-border)] border-t-[var(--kh-color-accent)]"
            role="status"
          ></div>
        </div>
      } @else if (data.mode === 'edit' && loadErrorKey()) {
        <p [class]="ERROR_BANNER_CLASS" role="alert">{{ loadErrorKey()! | transloco }}</p>
      } @else if (data.mode === 'edit' && notFound()) {
        <p class="text-[var(--kh-text-sm)] text-[var(--kh-color-text-2)]">
          {{ 'badgesAdmin.form.notFound' | transloco }}
        </p>
      } @else {
        @if (formErrorKey()) {
          <p #errorBanner [class]="ERROR_BANNER_CLASS + ' mb-4'" role="alert">
            {{ formErrorKey()! | transloco }}
          </p>
        }

        <form id="badge-form" class="flex flex-col gap-4" [formGroup]="form" (ngSubmit)="submit()">
          <div class="flex flex-col gap-1">
            <label for="badge-slug" [class]="LABEL_CLASS">{{
              'badgesAdmin.form.slug' | transloco
            }}</label>
            <input id="badge-slug" type="text" formControlName="slug" [class]="INPUT_CLASS" />
          </div>

          <div class="flex flex-col gap-1">
            <label for="badge-kind" [class]="LABEL_CLASS">{{
              'badgesAdmin.form.kind' | transloco
            }}</label>
            <select id="badge-kind" formControlName="kind" [class]="SELECT_CLASS">
              @for (kind of kinds; track kind) {
                <option [value]="kind">{{ 'badgesAdmin.kind.' + kind | transloco }}</option>
              }
            </select>
          </div>

          <div class="flex flex-col gap-1">
            <label for="badge-points" [class]="LABEL_CLASS">{{
              'badgesAdmin.form.pointsReward' | transloco
            }}</label>
            <input
              id="badge-points"
              type="number"
              min="0"
              formControlName="pointsReward"
              [class]="INPUT_CLASS"
            />
          </div>

          <div class="flex flex-col gap-1">
            <label for="badge-icon" [class]="LABEL_CLASS">{{
              'badgesAdmin.form.iconMediaId' | transloco
            }}</label>
            <input
              id="badge-icon"
              type="text"
              formControlName="iconMediaId"
              [class]="INPUT_CLASS"
            />
          </div>

          <label class="flex items-center gap-2 text-[var(--kh-text-base)]">
            <input type="checkbox" formControlName="isActive" class="h-4 w-4" />
            {{ 'badgesAdmin.form.isActive' | transloco }}
          </label>

          @if (form.controls.kind.value === 'automatic') {
            <fieldset
              class="rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border)] p-3"
            >
              <legend class="px-1 text-[var(--kh-text-sm)] font-medium">
                {{ 'badgesAdmin.form.ruleHeading' | transloco }}
              </legend>
              <div class="flex flex-col gap-3">
                <div class="flex flex-col gap-1">
                  <label for="badge-rule-type" [class]="LABEL_CLASS">{{
                    'badgesAdmin.form.ruleType' | transloco
                  }}</label>
                  <select id="badge-rule-type" formControlName="ruleType" [class]="SELECT_CLASS">
                    <option value="">{{ 'badgesAdmin.form.ruleTypeNone' | transloco }}</option>
                    @for (type of ruleTypes; track type) {
                      <option [value]="type">
                        {{ 'badgesAdmin.ruleType.' + type | transloco }}
                      </option>
                    }
                  </select>
                </div>

                @if (
                  form.controls.ruleType.value === 'tests_passed' ||
                  form.controls.ruleType.value === 'tests_passed_in_category'
                ) {
                  <div class="flex flex-col gap-1">
                    <label for="badge-rule-count" [class]="LABEL_CLASS">{{
                      'badgesAdmin.form.ruleCount' | transloco
                    }}</label>
                    <input
                      id="badge-rule-count"
                      type="number"
                      min="1"
                      formControlName="ruleCount"
                      [class]="INPUT_CLASS"
                    />
                  </div>
                }

                @if (form.controls.ruleType.value === 'total_points') {
                  <div class="flex flex-col gap-1">
                    <label for="badge-rule-points" [class]="LABEL_CLASS">{{
                      'badgesAdmin.form.rulePoints' | transloco
                    }}</label>
                    <input
                      id="badge-rule-points"
                      type="number"
                      min="1"
                      formControlName="rulePoints"
                      [class]="INPUT_CLASS"
                    />
                  </div>
                }

                @if (form.controls.ruleType.value === 'tests_passed_in_category') {
                  <div class="flex flex-col gap-1">
                    <label for="badge-rule-category" [class]="LABEL_CLASS">{{
                      'badgesAdmin.form.ruleCategory' | transloco
                    }}</label>
                    <select
                      id="badge-rule-category"
                      formControlName="ruleCategoryId"
                      [class]="SELECT_CLASS"
                    >
                      @for (option of categoryOptions(); track option.id) {
                        <option [value]="option.id">{{ option.label }}</option>
                      }
                    </select>
                    @if (
                      form.controls.ruleCategoryId.invalid && form.controls.ruleCategoryId.touched
                    ) {
                      <p [class]="FIELD_ERROR_CLASS">
                        {{ 'badgesAdmin.form.ruleCategory' | transloco }}
                      </p>
                    }
                  </div>
                }
              </div>
            </fieldset>
          }

          @for (locale of locales; track locale) {
            <fieldset
              class="rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border)] p-3"
            >
              <legend class="px-1 text-[var(--kh-text-sm)] font-medium">
                {{ 'common.languageSwitcher.' + locale | transloco }}
              </legend>
              <div class="flex flex-col gap-3" [formGroup]="translationGroup(locale)">
                <div class="flex flex-col gap-1">
                  <label [for]="'badge-name-' + locale" [class]="LABEL_CLASS">{{
                    'badgesAdmin.form.name' | transloco
                  }}</label>
                  <input
                    [id]="'badge-name-' + locale"
                    type="text"
                    formControlName="name"
                    [class]="INPUT_CLASS"
                  />
                </div>
                <div class="flex flex-col gap-1">
                  <label [for]="'badge-description-' + locale" [class]="LABEL_CLASS">{{
                    'badgesAdmin.form.description' | transloco
                  }}</label>
                  <textarea
                    [id]="'badge-description-' + locale"
                    formControlName="description"
                    rows="2"
                    [class]="TEXTAREA_CLASS"
                  ></textarea>
                </div>
              </div>
            </fieldset>
          }
        </form>
      }

      @if (ready() && data.mode === 'edit') {
        <div khFooter class="mr-auto flex items-center gap-3">
          @if (deleteArmed()) {
            <span [class]="FIELD_ERROR_CLASS" role="alert">{{
              'badgesAdmin.form.confirmDelete' | transloco
            }}</span>
            <button
              #confirmDeleteButton
              type="button"
              data-kh-badge-delete-confirm
              [class]="BTN_DANGER"
              [disabled]="submitting()"
              (click)="confirmDelete()"
            >
              {{ 'badgesAdmin.form.confirmButton' | transloco }}
            </button>
            <button
              type="button"
              data-kh-badge-delete-cancel
              [class]="BTN_SECONDARY"
              [disabled]="submitting()"
              (click)="deleteArmed.set(false)"
            >
              {{ 'badgesAdmin.form.cancelButton' | transloco }}
            </button>
          } @else {
            <button
              type="button"
              data-kh-badge-delete-arm
              [class]="BTN_DANGER_STROKED"
              [disabled]="submitting()"
              (click)="deleteArmed.set(true)"
            >
              {{ 'badgesAdmin.form.delete' | transloco }}
            </button>
          }
        </div>
      }
      @if (ready()) {
        <button
          khFooter
          type="button"
          data-kh-badge-cancel
          [class]="BTN_SECONDARY"
          [disabled]="submitting()"
          (click)="dialogRef.close()"
        >
          {{ 'badgesAdmin.form.cancel' | transloco }}
        </button>
      }
      @if (ready()) {
        <button
          khFooter
          type="submit"
          form="badge-form"
          data-kh-badge-save
          [class]="BTN_PRIMARY"
          [disabled]="submitting()"
        >
          {{ 'badgesAdmin.form.save' | transloco }}
        </button>
      }
    </kh-dialog-shell>
  `,
})
export class BadgeFormDialogComponent {
  protected readonly data = inject<BadgeFormDialogData>(DIALOG_DATA);
  protected readonly dialogRef = inject(DialogRef<BadgeFormDialogResult, BadgeFormDialogComponent>);
  private readonly api = inject(BadgesApiService);
  private readonly taxonomy = inject(TaxonomyApiService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);

  private readonly confirmDeleteButton =
    viewChild<ElementRef<HTMLButtonElement>>('confirmDeleteButton');
  private readonly errorBanner = viewChild<ElementRef<HTMLElement>>('errorBanner');

  protected readonly LABEL_CLASS = LABEL_CLASS;
  protected readonly INPUT_CLASS = INPUT_CLASS;
  protected readonly TEXTAREA_CLASS = TEXTAREA_CLASS;
  protected readonly SELECT_CLASS = SELECT_CLASS;
  protected readonly FIELD_ERROR_CLASS = FIELD_ERROR_CLASS;
  protected readonly ERROR_BANNER_CLASS = ERROR_BANNER_CLASS;
  protected readonly BTN_PRIMARY = BTN_PRIMARY;
  protected readonly BTN_SECONDARY = BTN_SECONDARY;
  protected readonly BTN_DANGER_STROKED = BTN_DANGER_STROKED;
  protected readonly BTN_DANGER = BTN_DANGER;

  readonly locales = LOCALE_CODES;
  readonly kinds = BADGE_KINDS;
  readonly ruleTypes = RULE_TYPES;

  readonly loading = signal(this.data.mode === 'edit');
  readonly loadErrorKey = signal<string | null>(null);
  readonly notFound = signal(false);
  readonly submitting = signal(false);
  readonly formErrorKey = signal<string | null>(null);
  readonly categoryOptions = signal<{ id: string; label: string }[]>([]);

  readonly deleteArmed = signal(false);

  readonly form = new FormGroup({
    slug: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    kind: new FormControl<BadgeKind>('manual', { nonNullable: true }),
    pointsReward: new FormControl(0, { nonNullable: true, validators: [Validators.min(0)] }),
    isActive: new FormControl(true, { nonNullable: true }),
    iconMediaId: new FormControl('', { nonNullable: true }),
    ruleType: new FormControl<RuleType>('', { nonNullable: true }),
    ruleCount: new FormControl<number | null>(null),
    rulePoints: new FormControl<number | null>(null),
    ruleCategoryId: new FormControl<string | null>(null),
    translations: new FormGroup({
      uz: makeTranslationGroup(),
      ru: makeTranslationGroup(),
      en: makeTranslationGroup(),
    }),
  });

  constructor() {
    this.taxonomy
      .getAdminCategories()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (rows) => this.categoryOptions.set(flattenCategories(rows, this.activeLocale())),
        error: () => this.categoryOptions.set([]),
      });

    // `ruleCategoryId` is required only while `kind === 'automatic'` AND
    // `ruleType === 'tests_passed_in_category'` — both controls can change independently
    // (including via `applyBadge`'s `form.reset(...)` in edit mode), so both are watched
    // and the validator is recomputed from each control's OWN current value, not the
    // emitted event, to avoid acting on a stale combination mid-reset.
    const updateRuleCategoryValidator = (): void => {
      const control = this.form.controls.ruleCategoryId;
      const needsCategory =
        this.form.controls.kind.value === 'automatic' &&
        this.form.controls.ruleType.value === 'tests_passed_in_category';
      control.setValidators(needsCategory ? [Validators.required] : []);
      control.updateValueAndValidity({ emitEvent: false });
    };
    this.form.controls.kind.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(updateRuleCategoryValidator);
    this.form.controls.ruleType.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(updateRuleCategoryValidator);

    if (this.data.mode === 'edit') {
      this.loadForEdit(this.data.badge.id);
    }

    // Move focus to the Confirm button the moment delete is armed — nothing else in the
    // footer visually flags the mode change, so a keyboard/screen-reader user landed on
    // the (now-removed) "Delete" button would otherwise lose their place entirely.
    effect(() => {
      if (this.deleteArmed()) {
        this.confirmDeleteButton()?.nativeElement.focus();
      }
    });

    // Scroll a save/delete error banner into view — this form is long enough that a 409
    // (e.g. `BADGE_IN_USE`) surfaced after clicking Save/Confirm near the bottom can land
    // below the fold, with nothing visible telling the admin the click did anything.
    // `afterNextRender` defers past the render that actually paints the banner (the effect
    // itself only proves `formErrorKey()` flipped, not that `errorBanner()`'s element
    // exists yet in this same tick).
    effect(() => {
      if (this.formErrorKey()) {
        afterNextRender(
          () => this.errorBanner()?.nativeElement.scrollIntoView({ block: 'nearest' }),
          { injector: this.injector },
        );
      }
    });
  }

  translationGroup(locale: LocaleCode): TranslationGroup {
    return this.form.controls.translations.controls[locale];
  }

  /** Gates both the body's form and the footer's Save/Cancel/Delete — `true` in create
   * mode immediately, and in edit mode once the locale walk resolves to a real badge
   * (never while loading, errored, or not found). */
  ready(): boolean {
    return (
      this.data.mode === 'create' || (!this.loading() && !this.loadErrorKey() && !this.notFound())
    );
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
    const translations: Partial<Record<LocaleCode, { name: string; description: string }>> = {};
    for (const locale of LOCALE_CODES) {
      const group = raw.translations[locale];
      const name = group.name.trim();
      const description = group.description.trim();
      if (name.length > 0 && description.length > 0) {
        translations[locale] = { name, description };
      }
    }

    const activeLocale = this.activeLocale();
    this.submitting.set(true);
    this.formErrorKey.set(null);

    const body: CreateBadgeRequest = {
      slug: raw.slug,
      kind: raw.kind,
      iconMediaId: raw.iconMediaId.trim().length > 0 ? raw.iconMediaId.trim() : undefined,
      // Never send a rule for a `manual` badge, however stale the (hidden) rule controls
      // still are from a previous `kind === 'automatic'` selection.
      rule:
        raw.kind === 'automatic'
          ? this.buildRule(raw.ruleType, raw.ruleCount, raw.rulePoints, raw.ruleCategoryId)
          : null,
      pointsReward: raw.pointsReward,
      isActive: raw.isActive,
      translations,
    };

    const request =
      this.data.mode === 'edit'
        ? this.api.patchBadge(this.data.badge.id, body, activeLocale)
        : this.api.createBadge(body, activeLocale);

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
    if (this.submitting() || this.data.mode !== 'edit') {
      return;
    }
    this.submitting.set(true);
    this.formErrorKey.set(null);
    this.api
      .deleteBadge(this.data.badge.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.submitting.set(false);
          this.deleteArmed.set(false);
          this.dialogRef.close(true);
        },
        error: (error: unknown) => {
          this.submitting.set(false);
          this.deleteArmed.set(false);
          this.formErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
        },
      });
  }

  private buildRule(
    ruleType: RuleType,
    ruleCount: number | null,
    rulePoints: number | null,
    ruleCategoryId: string | null,
  ): BadgeRule | null {
    switch (ruleType) {
      case 'tests_passed':
        return { type: 'tests_passed', count: ruleCount ?? 1 };
      case 'total_points':
        return { type: 'total_points', points: rulePoints ?? 1 };
      case 'perfect_score':
        return { type: 'perfect_score' };
      case 'tests_passed_in_category':
        return {
          type: 'tests_passed_in_category',
          categoryId: ruleCategoryId ?? '',
          count: ruleCount ?? 1,
        };
      default:
        return null;
    }
  }

  private activeLocale(): LocaleCode {
    return this.transloco.getActiveLang() as LocaleCode;
  }

  private applyBadge(
    canonical: BadgeDefinition,
    byLocale: Record<LocaleCode, BadgeDefinition | undefined>,
  ): void {
    const rule = canonical.rule;
    let ruleCount: number | null = null;
    let rulePoints: number | null = null;
    let ruleCategoryId: string | null = null;
    if (rule) {
      if (rule.type === 'tests_passed' || rule.type === 'tests_passed_in_category') {
        ruleCount = rule.count;
      }
      if (rule.type === 'total_points') {
        rulePoints = rule.points;
      }
      if (rule.type === 'tests_passed_in_category') {
        ruleCategoryId = rule.categoryId;
      }
    }
    this.form.reset({
      slug: canonical.slug,
      kind: canonical.kind,
      pointsReward: canonical.pointsReward,
      isActive: canonical.isActive,
      iconMediaId: canonical.iconMediaId ?? '',
      ruleType: ruleTypeOf(rule),
      ruleCount,
      rulePoints,
      ruleCategoryId,
    });
    for (const locale of LOCALE_CODES) {
      const row = byLocale[locale];
      // A row with no real translation for this locale either isn't present at all (the
      // locale-scoped walk never found the badge — impossible here since `canonical`
      // already proved it exists in at least one locale, but still checked defensively)
      // or came back resolved through the server's OWN locale-fallback: `translationFallback`
      // true, or `locale` not equal to the one requested, both mean "this text belongs to
      // a DIFFERENT locale" — never trusted as this locale's own value (Phase 7 T11c fix
      // pass: the previous version treated fallback-borrowed text as real and a save wrote
      // it back under this locale's key).
      const hasRealTranslation =
        row !== undefined && !row.translationFallback && row.locale === locale;
      this.translationGroup(locale).reset({
        name: hasRealTranslation ? row.name : '',
        description: hasRealTranslation ? row.description : '',
      });
    }
  }

  private searchBadgePage(
    locale: LocaleCode,
    id: string,
    cursor: string | undefined,
    pageCount: number,
  ): Observable<BadgeDefinition | undefined> {
    if (pageCount >= MAX_BADGE_SEARCH_PAGES) {
      return of(undefined);
    }
    return this.api.getBadges({ cursor }, locale).pipe(
      switchMap((page) => {
        const found = page.data.find((row) => row.id === id);
        if (found) {
          return of(found);
        }
        if (page.meta.hasMore && page.meta.nextCursor) {
          return this.searchBadgePage(locale, id, page.meta.nextCursor, pageCount + 1);
        }
        return of(undefined);
      }),
    );
  }

  private loadForEdit(id: string): void {
    this.loading.set(true);
    this.loadErrorKey.set(null);
    forkJoin({
      uz: this.searchBadgePage('uz', id, undefined, 0),
      ru: this.searchBadgePage('ru', id, undefined, 0),
      en: this.searchBadgePage('en', id, undefined, 0),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (byLocale) => {
          const canonical = byLocale.uz ?? byLocale.ru ?? byLocale.en;
          this.loading.set(false);
          if (!canonical) {
            this.notFound.set(true);
            return;
          }
          this.applyBadge(canonical, byLocale);
        },
        error: (error: unknown) => {
          this.loading.set(false);
          this.loadErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
        },
      });
  }
}
