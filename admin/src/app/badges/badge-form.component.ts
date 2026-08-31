import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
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

/** Shared form-field control classes — plain elements, no Angular Material, matching
 * `AdminUserDetailComponent`'s (`../roles`) restyled form controls. */
const LABEL_CLASS = 'text-[var(--kh-text-xs)] font-medium text-[var(--kh-color-text-2)]';
const INPUT_CLASS =
  'h-[var(--kh-control-height)] w-full rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] px-3 text-[var(--kh-text-base)] text-[var(--kh-color-ink)] placeholder:text-[var(--kh-color-text-3)]';
const TEXTAREA_CLASS =
  'min-h-[72px] w-full resize-y rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] px-3 py-[10px] text-[var(--kh-text-base)] text-[var(--kh-color-ink)]';
const SELECT_CLASS = INPUT_CLASS;
const FIELD_ERROR_CLASS = 'text-[var(--kh-text-xs)] text-[var(--kh-status-rejected-text)]';
const ERROR_BANNER_CLASS =
  'rounded-[var(--kh-radius-control)] border border-[var(--kh-status-rejected-border)] bg-[var(--kh-status-rejected-bg)] px-3 py-2 text-[var(--kh-text-sm)] text-[var(--kh-status-rejected-text)]';
const SUCCESS_BANNER_CLASS =
  'rounded-[var(--kh-radius-control)] border border-[var(--kh-status-published-border)] bg-[var(--kh-status-published-bg)] px-3 py-2 text-[var(--kh-text-sm)] text-[var(--kh-status-published-text)]';
const BTN_PRIMARY =
  'flex h-[var(--kh-control-height)] items-center justify-center rounded-[var(--kh-radius-control)] bg-[var(--kh-color-accent)] px-4 text-[var(--kh-text-base)] font-medium text-white hover:bg-[var(--kh-color-accent-hover)] disabled:cursor-not-allowed disabled:opacity-60';
const BTN_SECONDARY =
  'flex h-[var(--kh-control-height)] items-center justify-center rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] bg-[var(--kh-color-surface)] px-4 text-[var(--kh-text-base)] font-medium text-[var(--kh-color-text-2)] disabled:cursor-not-allowed disabled:opacity-60';
const BTN_DANGER_STROKED =
  'flex h-8 items-center justify-center rounded-[var(--kh-radius-control)] border border-[var(--kh-status-rejected-border)] bg-[var(--kh-color-surface)] px-3 text-[var(--kh-text-sm)] font-medium text-[var(--kh-status-rejected-text)] hover:bg-[var(--kh-status-rejected-bg)] disabled:cursor-not-allowed disabled:opacity-60';
const BTN_DANGER_FLAT =
  'flex h-8 items-center justify-center rounded-[var(--kh-radius-control)] bg-[var(--kh-status-rejected-text)] px-3 text-[var(--kh-text-sm)] font-medium text-white disabled:cursor-not-allowed disabled:opacity-60';

/**
 * Create (`/badges/new`) and edit (`/badges/{id}`) in one component — `POST`/
 * `PATCH`/`DELETE /admin/badges` (docs/05-API.md § Moderation (admin panel);
 * `packages/contracts/src/badges.ts`). Archiving is the `isActive` checkbox plus Save
 * (`PATCH … { isActive: false }`); there is no separate quick-toggle action.
 *
 * There is no `GET /admin/badges/{id}` single-item read, and `GET /admin/badges` resolves
 * each row to ONE locale — so, in edit mode, prefilling all three locales' translations
 * means walking the cursor-paginated list up to `MAX_BADGE_SEARCH_PAGES` pages, once per
 * locale, in parallel (`searchBadgePage`/`loadForEdit`) — the same bounded-walk shape
 * `ModerationDetailComponent`/`AdminUserDetailComponent` already use for a cold cache,
 * just fanned out over `uz`/`ru`/`en` since there is no cache to hit first here.
 *
 * **Fallback resurrection fix (Phase 7 T11c fix pass)**: `GET /admin/badges?…` resolves
 * each row's `name`/`description` through the SAME locale-fallback logic the public read
 * uses for display, and flags it — `translationFallback: true` and/or `locale !==` the
 * `Accept-Language` that was requested means that locale borrowed another locale's text,
 * not its own. `applyBadge` only trusts a locale's `name`/`description` when the row for
 * that locale search came back with `translationFallback === false` AND `locale` matching
 * the one requested; otherwise the field prefills EMPTY, so a save can never write a
 * borrowed string back under a locale that never had a real translation.
 *
 * `iconMediaId` is a raw UUID text field — this app has no media picker yet (Phase 7 T11
 * scope did not include one); `ruleCategoryId` (for the `tests_passed_in_category` rule)
 * uses a proper `<select>` instead, fed by `TaxonomyApiService.getAdminCategories`,
 * since the categories screen this same task built never displays a category's raw id
 * anywhere an admin could copy it from. `ruleCategoryId` is only required — and `rule` is
 * only ever sent — while `kind === 'automatic'`; switching `kind` back to `manual` nulls
 * `rule` on submit regardless of whatever the (now-hidden) rule controls still hold.
 *
 * Restyled to the design system (Phase 7.5 C5, `docs/06-ROADMAP.md`) — breadcrumb, a
 * single card layout, plain form controls and the same two-step arm/confirm delete
 * pattern `AdminUserDetailComponent` (`../roles`) uses. Angular Material is dropped, same
 * posture as every other C2–C4 restyle. Form structure, validation and API calls are
 * unchanged — this is a pure restyle.
 */
@Component({
  selector: 'app-badge-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, TranslocoPipe],
  template: `
    <a
      routerLink="/badges"
      class="mb-4 inline-flex items-center gap-1 text-[var(--kh-text-sm)] font-medium text-[var(--kh-color-text-2)] hover:text-[var(--kh-color-accent)]"
    >
      <span aria-hidden="true">←</span> {{ 'badgesAdmin.form.backToList' | transloco }}
    </a>

    @if (loading()) {
      <div class="flex justify-center py-16">
        <div
          class="h-8 w-8 animate-spin rounded-full border-2 border-[var(--kh-color-border)] border-t-[var(--kh-color-accent)]"
          role="status"
        ></div>
      </div>
    } @else if (loadErrorKey()) {
      <p [class]="ERROR_BANNER_CLASS" role="alert">{{ loadErrorKey()! | transloco }}</p>
    } @else if (notFound()) {
      <p class="text-[var(--kh-text-sm)] text-[var(--kh-color-text-2)]">
        {{ 'badgesAdmin.form.notFound' | transloco }}
      </p>
    } @else {
      <div
        class="max-w-2xl rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] p-5 shadow-[var(--kh-shadow-sm)]"
      >
        <h1 class="mb-4 text-[var(--kh-text-lg)] font-semibold">
          {{
            (badgeId ? 'badgesAdmin.form.editHeading' : 'badgesAdmin.form.createHeading')
              | transloco
          }}
        </h1>

        @if (formErrorKey()) {
          <p [class]="ERROR_BANNER_CLASS + ' mb-4'" role="alert">
            {{ formErrorKey()! | transloco }}
          </p>
        }

        @if (saved()) {
          <p role="status" [class]="SUCCESS_BANNER_CLASS + ' mb-4'">
            {{ 'badgesAdmin.form.saved' | transloco }}
          </p>
        }

        <form class="flex flex-col gap-4" [formGroup]="form" (ngSubmit)="submit()">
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

          <div class="flex flex-wrap items-center gap-3">
            <button type="submit" [class]="BTN_PRIMARY" [disabled]="submitting()">
              {{ 'badgesAdmin.form.save' | transloco }}
            </button>
          </div>
        </form>

        @if (badgeId) {
          <div class="mt-6 border-t border-[var(--kh-color-border)] pt-4">
            @if (deleteErrorKey()) {
              <p [class]="ERROR_BANNER_CLASS + ' mb-3'">{{ deleteErrorKey()! | transloco }}</p>
            }
            @if (deleteArmed()) {
              <div class="flex items-center gap-3">
                <span class="text-[var(--kh-text-sm)] text-[var(--kh-status-rejected-text)]">{{
                  'badgesAdmin.form.confirmDelete' | transloco
                }}</span>
                <button
                  type="button"
                  [class]="BTN_DANGER_FLAT"
                  [disabled]="deleting()"
                  (click)="confirmDelete(badgeId)"
                >
                  {{ 'badgesAdmin.form.confirmButton' | transloco }}
                </button>
                <button
                  type="button"
                  [class]="BTN_SECONDARY"
                  [disabled]="deleting()"
                  (click)="deleteArmed.set(false)"
                >
                  {{ 'badgesAdmin.form.cancelButton' | transloco }}
                </button>
              </div>
            } @else {
              <button type="button" [class]="BTN_DANGER_STROKED" (click)="deleteArmed.set(true)">
                {{ 'badgesAdmin.form.delete' | transloco }}
              </button>
            }
          </div>
        }
      </div>
    }
  `,
})
export class BadgeFormComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(BadgesApiService);
  private readonly taxonomy = inject(TaxonomyApiService);
  private readonly transloco = inject(TranslocoService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly LABEL_CLASS = LABEL_CLASS;
  protected readonly INPUT_CLASS = INPUT_CLASS;
  protected readonly TEXTAREA_CLASS = TEXTAREA_CLASS;
  protected readonly SELECT_CLASS = SELECT_CLASS;
  protected readonly FIELD_ERROR_CLASS = FIELD_ERROR_CLASS;
  protected readonly ERROR_BANNER_CLASS = ERROR_BANNER_CLASS;
  protected readonly SUCCESS_BANNER_CLASS = SUCCESS_BANNER_CLASS;
  protected readonly BTN_PRIMARY = BTN_PRIMARY;
  protected readonly BTN_SECONDARY = BTN_SECONDARY;
  protected readonly BTN_DANGER_STROKED = BTN_DANGER_STROKED;
  protected readonly BTN_DANGER_FLAT = BTN_DANGER_FLAT;

  readonly badgeId: string | null;
  readonly locales = LOCALE_CODES;
  readonly kinds = BADGE_KINDS;
  readonly ruleTypes = RULE_TYPES;

  readonly loading = signal(true);
  readonly loadErrorKey = signal<string | null>(null);
  readonly notFound = signal(false);
  readonly submitting = signal(false);
  readonly formErrorKey = signal<string | null>(null);
  readonly saved = signal(false);
  readonly categoryOptions = signal<{ id: string; label: string }[]>([]);

  readonly deleteArmed = signal(false);
  readonly deleting = signal(false);
  readonly deleteErrorKey = signal<string | null>(null);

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
    this.badgeId = this.route.snapshot.paramMap.get('id');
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

    if (this.badgeId) {
      this.loadForEdit(this.badgeId);
    } else {
      this.loading.set(false);
    }
  }

  translationGroup(locale: LocaleCode): TranslationGroup {
    return this.form.controls.translations.controls[locale];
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
    this.saved.set(false);

    const body: CreateBadgeRequest = {
      slug: raw.slug,
      kind: raw.kind,
      iconMediaId: raw.iconMediaId.trim().length > 0 ? raw.iconMediaId.trim() : undefined,
      // Never send a rule for a `manual` badge, however stale the (hidden) rule controls
      // still are from a previous `kind === 'automatic'` selection (review finding, MINOR).
      rule:
        raw.kind === 'automatic'
          ? this.buildRule(raw.ruleType, raw.ruleCount, raw.rulePoints, raw.ruleCategoryId)
          : null,
      pointsReward: raw.pointsReward,
      isActive: raw.isActive,
      translations,
    };

    const request = this.badgeId
      ? this.api.patchBadge(this.badgeId, body, activeLocale)
      : this.api.createBadge(body, activeLocale);

    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (row) => {
        this.submitting.set(false);
        this.saved.set(true);
        if (!this.badgeId) {
          void this.router.navigate(['/badges', row.id]);
        }
      },
      error: (error: unknown) => {
        this.submitting.set(false);
        this.formErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
      },
    });
  }

  confirmDelete(id: string): void {
    if (this.deleting()) {
      return;
    }
    this.deleting.set(true);
    this.deleteErrorKey.set(null);
    this.api
      .deleteBadge(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.deleting.set(false);
          void this.router.navigate(['/badges']);
        },
        error: (error: unknown) => {
          this.deleting.set(false);
          this.deleteArmed.set(false);
          this.deleteErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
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
      // a DIFFERENT locale" — never trusted as this locale's own value (review finding,
      // CRITICAL: the previous version treated fallback-borrowed text as real and a save
      // wrote it back under this locale's key).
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
