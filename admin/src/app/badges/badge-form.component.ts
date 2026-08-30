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
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import {
  BADGE_KINDS,
  LOCALE_CODES,
  type BadgeDefinition,
  type BadgeKind,
  type BadgeRule,
  type CategoryTreeNode,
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

function flattenCategories(
  nodes: readonly CategoryTreeNode[],
  depth = 0,
): { id: string; label: string }[] {
  const out: { id: string; label: string }[] = [];
  for (const node of nodes) {
    out.push({ id: node.id, label: `${'— '.repeat(depth)}${node.name}` });
    out.push(...flattenCategories(node.children, depth + 1));
  }
  return out;
}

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
 * `iconMediaId` is a raw UUID text field — this app has no media picker yet (Phase 7 T11
 * scope did not include one); `ruleCategoryId` (for the `tests_passed_in_category` rule)
 * uses a proper `<mat-select>` instead, fed by `TaxonomyApiService.getCategoryTree`, since
 * the categories screen this same task built never displays a category's raw id anywhere
 * an admin could copy it from.
 */
@Component({
  selector: 'app-badge-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    RouterLink,
    TranslocoPipe,
    MatButtonModule,
    MatCardModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressSpinnerModule,
    MatSelectModule,
  ],
  template: `
    <a routerLink="/badges" class="mb-4 inline-block text-sm text-gray-600 hover:underline">
      {{ 'badgesAdmin.form.backToList' | transloco }}
    </a>

    @if (loading()) {
      <mat-spinner diameter="32" />
    } @else if (loadErrorKey()) {
      <p
        class="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
        role="alert"
      >
        {{ loadErrorKey()! | transloco }}
      </p>
    } @else if (notFound()) {
      <p class="text-gray-600">{{ 'badgesAdmin.form.notFound' | transloco }}</p>
    } @else {
      <mat-card class="max-w-xl p-4">
        <h1 class="mb-3 text-xl font-semibold">
          {{
            (badgeId ? 'badgesAdmin.form.editHeading' : 'badgesAdmin.form.createHeading')
              | transloco
          }}
        </h1>

        @if (formErrorKey()) {
          <p
            class="mb-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
            role="alert"
          >
            {{ formErrorKey()! | transloco }}
          </p>
        }

        @if (saved()) {
          <p role="status" class="mb-4 text-sm text-green-800">
            {{ 'badgesAdmin.form.saved' | transloco }}
          </p>
        }

        <form class="flex flex-col gap-4" [formGroup]="form" (ngSubmit)="submit()">
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>{{ 'badgesAdmin.form.slug' | transloco }}</mat-label>
            <input matInput formControlName="slug" />
          </mat-form-field>

          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>{{ 'badgesAdmin.form.kind' | transloco }}</mat-label>
            <mat-select formControlName="kind">
              @for (kind of kinds; track kind) {
                <mat-option [value]="kind">{{ 'badgesAdmin.kind.' + kind | transloco }}</mat-option>
              }
            </mat-select>
          </mat-form-field>

          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>{{ 'badgesAdmin.form.pointsReward' | transloco }}</mat-label>
            <input matInput type="number" min="0" formControlName="pointsReward" />
          </mat-form-field>

          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>{{ 'badgesAdmin.form.iconMediaId' | transloco }}</mat-label>
            <input matInput formControlName="iconMediaId" />
          </mat-form-field>

          <mat-checkbox formControlName="isActive">
            {{ 'badgesAdmin.form.isActive' | transloco }}
          </mat-checkbox>

          @if (form.controls.kind.value === 'automatic') {
            <fieldset class="rounded border border-gray-200 p-3">
              <legend class="px-1 text-sm font-medium">
                {{ 'badgesAdmin.form.ruleHeading' | transloco }}
              </legend>
              <div class="flex flex-col gap-3">
                <mat-form-field appearance="outline" subscriptSizing="dynamic">
                  <mat-label>{{ 'badgesAdmin.form.ruleType' | transloco }}</mat-label>
                  <mat-select formControlName="ruleType">
                    <mat-option value="">{{
                      'badgesAdmin.form.ruleTypeNone' | transloco
                    }}</mat-option>
                    @for (type of ruleTypes; track type) {
                      <mat-option [value]="type">{{
                        'badgesAdmin.ruleType.' + type | transloco
                      }}</mat-option>
                    }
                  </mat-select>
                </mat-form-field>

                @if (
                  form.controls.ruleType.value === 'tests_passed' ||
                  form.controls.ruleType.value === 'tests_passed_in_category'
                ) {
                  <mat-form-field appearance="outline" subscriptSizing="dynamic">
                    <mat-label>{{ 'badgesAdmin.form.ruleCount' | transloco }}</mat-label>
                    <input matInput type="number" min="1" formControlName="ruleCount" />
                  </mat-form-field>
                }

                @if (form.controls.ruleType.value === 'total_points') {
                  <mat-form-field appearance="outline" subscriptSizing="dynamic">
                    <mat-label>{{ 'badgesAdmin.form.rulePoints' | transloco }}</mat-label>
                    <input matInput type="number" min="1" formControlName="rulePoints" />
                  </mat-form-field>
                }

                @if (form.controls.ruleType.value === 'tests_passed_in_category') {
                  <mat-form-field appearance="outline" subscriptSizing="dynamic">
                    <mat-label>{{ 'badgesAdmin.form.ruleCategory' | transloco }}</mat-label>
                    <mat-select formControlName="ruleCategoryId">
                      @for (option of categoryOptions(); track option.id) {
                        <mat-option [value]="option.id">{{ option.label }}</mat-option>
                      }
                    </mat-select>
                  </mat-form-field>
                }
              </div>
            </fieldset>
          }

          @for (locale of locales; track locale) {
            <fieldset class="rounded border border-gray-200 p-3">
              <legend class="px-1 text-sm font-medium">
                {{ 'common.languageSwitcher.' + locale | transloco }}
              </legend>
              <div class="flex flex-col gap-3" [formGroup]="translationGroup(locale)">
                <mat-form-field appearance="outline" subscriptSizing="dynamic">
                  <mat-label>{{ 'badgesAdmin.form.name' | transloco }}</mat-label>
                  <input matInput formControlName="name" />
                </mat-form-field>
                <mat-form-field appearance="outline" subscriptSizing="dynamic">
                  <mat-label>{{ 'badgesAdmin.form.description' | transloco }}</mat-label>
                  <textarea matInput formControlName="description" rows="2"></textarea>
                </mat-form-field>
              </div>
            </fieldset>
          }

          <div class="flex flex-wrap items-center gap-3">
            <button mat-flat-button color="primary" type="submit" [disabled]="submitting()">
              {{ 'badgesAdmin.form.save' | transloco }}
            </button>
          </div>
        </form>

        @if (badgeId) {
          <div class="mt-6 border-t pt-4">
            @if (deleteErrorKey()) {
              <p
                class="mb-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
                role="alert"
              >
                {{ deleteErrorKey()! | transloco }}
              </p>
            }
            @if (deleteArmed()) {
              <div class="flex items-center gap-3">
                <span class="text-sm text-red-900">{{
                  'badgesAdmin.form.confirmDelete' | transloco
                }}</span>
                <button
                  mat-flat-button
                  color="warn"
                  type="button"
                  [disabled]="deleting()"
                  (click)="confirmDelete(badgeId)"
                >
                  {{ 'badgesAdmin.form.confirmButton' | transloco }}
                </button>
                <button
                  mat-button
                  type="button"
                  [disabled]="deleting()"
                  (click)="deleteArmed.set(false)"
                >
                  {{ 'badgesAdmin.form.cancelButton' | transloco }}
                </button>
              </div>
            } @else {
              <button mat-stroked-button color="warn" type="button" (click)="deleteArmed.set(true)">
                {{ 'badgesAdmin.form.delete' | transloco }}
              </button>
            }
          </div>
        }
      </mat-card>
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
      .getCategoryTree(this.activeLocale())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (tree) => this.categoryOptions.set(flattenCategories(tree)),
        error: () => this.categoryOptions.set([]),
      });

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
      rule: this.buildRule(raw.ruleType, raw.ruleCount, raw.rulePoints, raw.ruleCategoryId),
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
      this.translationGroup(locale).reset({
        name: row?.name ?? '',
        description: row?.description ?? '',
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
