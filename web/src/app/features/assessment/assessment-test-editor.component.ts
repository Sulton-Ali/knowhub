import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import type { TestAuthoringDetailResponse, TestAuthoringItem } from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import { firstValueFrom } from 'rxjs';

import { AssessmentAuthoringApiService } from '../../api/assessment-authoring-api.service';
import { knowhubApiErrorCode } from '../../api/knowhub-api-error';
import { TaxonomyApiService } from '../../api/taxonomy-api.service';

import {
  canReplaceTestPoolWithSelection,
  readPoolCacheFromStorage,
} from './assessment-test-editor-pool-guard';

const POOL_CACHE_PREFIX = 'knowhub:assessment-pool:';

@Component({
  selector: 'app-assessment-test-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ReactiveFormsModule, TranslocoPipe, DatePipe],
  template: `
    <div class="mx-auto flex max-w-3xl flex-col gap-6">
      <header class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-col gap-1">
          <a
            routerLink="/author/assessment/tests"
            class="w-fit text-sm font-medium text-accent hover:text-accent-hover"
          >
            {{ 'assessmentEditor.backToTests' | transloco }}
          </a>
          <h1 class="text-2xl font-semibold tracking-tight text-ink">
            {{
              (isCreate() ? 'assessmentEditor.newTestTitle' : 'assessmentEditor.editTestTitle')
                | transloco
            }}
          </h1>
        </div>
        @if (!isCreate() && test()?.status === 'draft') {
          <button
            type="button"
            class="inline-flex h-9 items-center rounded-control bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
            [disabled]="submitting()"
            (click)="submitForReview()"
          >
            {{ 'assessmentEditor.submitTest' | transloco }}
          </button>
        }
      </header>

      @if (errorKey()) {
        <p class="rounded-card border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
          {{ errorKey()! | transloco }}
        </p>
      }

      @if (rejectionBanner(); as review) {
        <div
          class="rounded-card border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
          data-testid="assessment-test-editor-rejection-banner"
        >
          <p class="font-semibold" data-testid="assessment-test-editor-rejection-decision">
            {{ 'assessmentEditor.latestReview.decision.' + review.decision | transloco }}
          </p>
          @if (review.reason) {
            <p class="mt-1" data-testid="assessment-test-editor-rejection-reason">
              {{ review.reason }}
            </p>
          }
          <p class="mt-1 text-xs text-red-700" data-testid="assessment-test-editor-rejection-date">
            {{ review.createdAt | date: 'mediumDate' }}
          </p>
        </div>
      }

      @if (isCreate()) {
        <section
          class="flex flex-col gap-4 rounded-card border border-border bg-surface p-5 shadow-card"
        >
          <form class="flex flex-col gap-4" [formGroup]="createForm" (ngSubmit)="createTest()">
            <label class="flex flex-col gap-1.5">
              <span class="text-sm font-medium text-ink">{{
                'assessmentEditor.fields.title' | transloco
              }}</span>
              <input
                type="text"
                class="w-full rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                formControlName="title"
              />
            </label>
            <label class="flex flex-col gap-1.5">
              <span class="text-sm font-medium text-ink">{{
                'assessmentEditor.category' | transloco
              }}</span>
              <select
                class="w-full rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                formControlName="categoryId"
              >
                @for (cat of categories(); track cat.id) {
                  <option [value]="cat.id">{{ cat.name }}</option>
                }
              </select>
            </label>
            <button
              type="submit"
              class="inline-flex h-9 w-fit items-center rounded-control bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
              [disabled]="createForm.invalid || creating()"
            >
              {{ 'assessmentEditor.createTest' | transloco }}
            </button>
          </form>
        </section>
      } @else if (test()) {
        <section
          class="flex flex-col gap-4 rounded-card border border-border bg-surface p-5 shadow-card"
        >
          <form class="flex flex-col gap-4" [formGroup]="configForm" (ngSubmit)="saveConfig()">
            <label class="flex flex-col gap-1.5">
              <span class="text-sm font-medium text-ink">{{
                'assessmentEditor.fields.sampleCount' | transloco
              }}</span>
              <input
                type="number"
                min="1"
                class="w-full rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                formControlName="questionCount"
              />
            </label>
            <label class="flex flex-col gap-1.5">
              <span class="text-sm font-medium text-ink">{{
                'assessmentEditor.fields.timeLimitMinutes' | transloco
              }}</span>
              <input
                type="number"
                min="1"
                class="w-full rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                formControlName="timeLimitMinutes"
              />
            </label>
            <label class="flex flex-col gap-1.5">
              <span class="text-sm font-medium text-ink">{{
                'assessmentEditor.fields.passScorePercent' | transloco
              }}</span>
              <input
                type="number"
                min="1"
                max="100"
                class="w-full rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                formControlName="passScorePercent"
              />
            </label>
            <button
              type="submit"
              class="inline-flex h-9 w-fit items-center rounded-control border border-border bg-surface px-4 text-sm font-medium text-ink shadow-card hover:border-accent disabled:opacity-50"
              [disabled]="configSaving() || !isEditable()"
            >
              {{ 'assessmentEditor.saveConfig' | transloco }}
            </button>
          </form>
        </section>

        <section
          class="flex flex-col gap-3 rounded-card border border-border bg-surface p-5 shadow-card"
        >
          <h2 class="text-lg font-semibold text-ink">
            {{ 'assessmentEditor.poolHeading' | transloco }}
          </h2>
          <p class="text-sm text-muted">
            {{
              'assessmentEditor.poolHint'
                | transloco: { pool: selectedPoolIds().length, sample: test()!.questionCount }
            }}
          </p>
          @if (!poolHydratedKnown()) {
            <p
              class="rounded-card border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950"
            >
              {{ 'assessmentEditor.poolColdOpenWarning' | transloco }}
            </p>
          }
          <label class="flex flex-col gap-1.5">
            <span class="text-sm font-medium text-ink">{{
              'assessmentEditor.pickBank' | transloco
            }}</span>
            <select
              class="w-full max-w-md rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
              [value]="activeBankId()"
              (change)="onBankChange($event)"
            >
              @for (bank of banks(); track bank.id) {
                <option [value]="bank.id">{{ bank.name }}</option>
              }
            </select>
          </label>
          @if (poolLoading()) {
            <p class="text-sm text-muted">{{ 'content.loading' | transloco }}</p>
          } @else {
            <ul class="flex max-h-64 flex-col gap-2 overflow-y-auto">
              @for (q of bankQuestions(); track q.id) {
                <li>
                  <label class="flex items-start gap-2 text-sm text-ink">
                    <input
                      type="checkbox"
                      class="mt-0.5 h-4 w-4 rounded border-border accent-accent"
                      [checked]="selectedPoolIds().includes(q.id)"
                      [disabled]="!isEditable()"
                      (change)="togglePoolQuestion(q.id, $event)"
                    />
                    <span>{{ q.prompt }}</span>
                  </label>
                </li>
              }
            </ul>
          }
          <button
            type="button"
            class="inline-flex h-9 w-fit items-center rounded-control bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
            [disabled]="poolSaving() || !isEditable() || !canSavePool()"
            (click)="savePool()"
          >
            {{ 'assessmentEditor.savePool' | transloco }}
          </button>
        </section>
      } @else {
        <p class="text-sm text-muted">{{ 'content.loading' | transloco }}</p>
      }
    </div>
  `,
})
export class AssessmentTestEditorComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(AssessmentAuthoringApiService);
  private readonly taxonomy = inject(TaxonomyApiService);
  private readonly transloco = inject(TranslocoService);

  readonly isCreate = signal(false);
  readonly test = signal<TestAuthoringItem | null>(null);

  /**
   * `draft --> rejected --> draft` (docs/05-API.md § Assessment — authoring): `PATCH
   * /tests/{id}` and `PUT /tests/{id}/questions` both accept a `rejected` test, and the
   * first successful write on it reopens it to `draft`, mirroring
   * `ContentEditorComponent`'s `EDITABLE_STATUSES`. Gates the config form and pool
   * controls; the top submit button stays `status === 'draft'`-only (§ template) since
   * `POST /tests/{id}/submit` has no `rejected` acceptance path of its own — a rejected
   * test must be edited (reopened) before it can be resubmitted.
   */
  readonly isEditable = computed(() => {
    const status = this.test()?.status;
    return status === 'draft' || status === 'rejected';
  });

  /**
   * `latestReview` now populates on cold open too (owner ruling, 2026-08-30, P7-T18
   * scope amendment, closing the gap the first pass of this task reported rather than
   * worked around): `GET /tests`'s list rows carry it, same field/shape as `PUT
   * /tests/{id}/questions`'s detail response, so `bootstrap` sets this straight from the
   * matched `listTests` row before the teacher makes any edit.
   *
   * `PUT /tests/{id}/questions` still ALSO refreshes it after a pool save — worth
   * keeping, not redundant: that write reopens a `rejected` test to `draft` as part of
   * its own success (`assessment.service.ts#replaceTestPool` calls `reopenIfRejected`
   * unconditionally on every accepted write), so its response can show the historical
   * decision even once `status` has already moved on. Gating the banner on the review
   * `decision` itself (below), not on `status`, is what makes both sources correct with
   * the same check: visible while still `rejected` (cold open) AND immediately after the
   * reopening write (historical context) — either way until the NEXT moderation decision
   * replaces `latestReview` (e.g. a later `approved` naturally clears the banner).
   */
  readonly latestReview = signal<TestAuthoringDetailResponse['latestReview']>(null);
  readonly rejectionBanner = computed(() => {
    const review = this.latestReview();
    if (!review || (review.decision !== 'rejected' && review.decision !== 'changes_requested')) {
      return null;
    }
    return review;
  });

  readonly categories = signal<{ id: string; name: string }[]>([]);
  readonly banks = signal<{ id: string; name: string }[]>([]);
  readonly bankQuestions = signal<{ id: string; prompt: string }[]>([]);
  readonly activeBankId = signal('');
  readonly selectedPoolIds = signal<string[]>([]);
  /** True when pool IDs came from session cache or a successful save this tab session. */
  readonly poolHydratedKnown = signal(false);
  /** True after hydration or edits if the pool was non-empty (allows intentional clear save). */
  readonly poolEverNonEmptySinceHydrated = signal(false);
  readonly canSavePool = computed(() =>
    canReplaceTestPoolWithSelection({
      poolHydratedKnown: this.poolHydratedKnown(),
      poolEverNonEmptySinceHydrated: this.poolEverNonEmptySinceHydrated(),
      selectedCount: this.selectedPoolIds().length,
    }),
  );
  readonly loading = signal(true);
  readonly poolLoading = signal(false);
  readonly creating = signal(false);
  readonly configSaving = signal(false);
  readonly poolSaving = signal(false);
  readonly submitting = signal(false);
  readonly errorKey = signal<string | null>(null);

  readonly createForm = new FormGroup({
    title: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    categoryId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
  });

  readonly configForm = new FormGroup({
    questionCount: new FormControl(20, { nonNullable: true, validators: [Validators.min(1)] }),
    timeLimitMinutes: new FormControl(30, { nonNullable: true, validators: [Validators.min(1)] }),
    passScorePercent: new FormControl(70, {
      nonNullable: true,
      validators: [Validators.min(1), Validators.max(100)],
    }),
  });

  constructor() {
    void this.bootstrap();
  }

  private async bootstrap(): Promise<void> {
    const testId = this.route.snapshot.paramMap.get('id');
    this.isCreate.set(testId === null);

    const locale = this.transloco.getActiveLang() as I18nLocale;
    try {
      const [cats, banksPage] = await Promise.all([
        firstValueFrom(this.taxonomy.listCategories(locale)),
        firstValueFrom(this.api.listBanks({ limit: 50 })),
      ]);
      this.categories.set(cats.data.map((row) => ({ id: row.id, name: row.name })));
      this.banks.set(banksPage.data.map((row) => ({ id: row.id, name: row.name })));
      if (cats.data[0]) {
        this.createForm.controls.categoryId.setValue(cats.data[0].id);
      }
      if (banksPage.data[0]) {
        this.activeBankId.set(banksPage.data[0].id);
        await this.loadBankQuestions(banksPage.data[0].id);
      }

      if (this.isCreate()) {
        this.loading.set(false);
        return;
      }

      if (!testId) {
        this.errorKey.set('errors.NOT_FOUND');
        this.loading.set(false);
        return;
      }

      const page = await firstValueFrom(this.api.listTests({ limit: 100 }));
      const found = page.data.find((row) => row.id === testId);
      if (!found) {
        this.errorKey.set('errors.NOT_FOUND');
        this.loading.set(false);
        return;
      }
      this.test.set(found);
      this.latestReview.set(found.latestReview);
      this.configForm.patchValue({
        questionCount: found.questionCount,
        timeLimitMinutes: found.timeLimitSeconds ? Math.round(found.timeLimitSeconds / 60) : 30,
        passScorePercent: Number(found.passScorePercent),
      });
      // Full pool restore should use GET /tests/{id} when a detail endpoint is available.
      this.applyPoolCache(testId);
    } catch (error: unknown) {
      this.errorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    } finally {
      this.loading.set(false);
    }
  }

  private applyPoolCache(testId: string): void {
    if (typeof sessionStorage === 'undefined') {
      this.poolHydratedKnown.set(false);
      this.selectedPoolIds.set([]);
      return;
    }
    const cache = readPoolCacheFromStorage(sessionStorage, testId, POOL_CACHE_PREFIX);
    this.selectedPoolIds.set(cache.ids);
    this.poolHydratedKnown.set(cache.hasEntry);
    if (cache.hasEntry && cache.ids.length > 0) {
      this.poolEverNonEmptySinceHydrated.set(true);
    }
  }

  private writePoolCache(testId: string, ids: string[]): void {
    if (typeof sessionStorage === 'undefined') {
      return;
    }
    sessionStorage.setItem(`${POOL_CACHE_PREFIX}${testId}`, JSON.stringify(ids));
  }

  async createTest(): Promise<void> {
    if (this.createForm.invalid) {
      return;
    }
    this.creating.set(true);
    this.errorKey.set(null);
    const value = this.createForm.getRawValue();
    const slug = value.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    try {
      const item = await firstValueFrom(
        this.api.createTest({
          categoryId: value.categoryId,
          originalLocale: 'uz',
          accessLevel: 'registered',
          timeLimitSeconds: 30 * 60,
          questionCount: 20,
          passScorePercent: 70,
          shuffleQuestions: true,
          shuffleOptions: true,
          revealAnswers: 'after_submit',
          pointsReward: 10,
          grantsCertificate: false,
          translations: [{ locale: 'uz', title: value.title, slug: slug || 'test' }],
        }),
      );
      await this.router.navigate(['/author/assessment/tests', item.id, 'edit']);
    } catch (error: unknown) {
      this.errorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    } finally {
      this.creating.set(false);
    }
  }

  async saveConfig(): Promise<void> {
    const current = this.test();
    if (!current || !this.isEditable()) {
      return;
    }
    this.configSaving.set(true);
    this.errorKey.set(null);
    const value = this.configForm.getRawValue();
    try {
      const updated = await firstValueFrom(
        this.api.patchTest(current.id, {
          questionCount: value.questionCount,
          timeLimitSeconds: value.timeLimitMinutes * 60,
          passScorePercent: value.passScorePercent,
        }),
      );
      this.test.set(updated);
    } catch (error: unknown) {
      this.errorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    } finally {
      this.configSaving.set(false);
    }
  }

  async onBankChange(event: Event): Promise<void> {
    const select = event.target as HTMLSelectElement;
    const bankId = select.value;
    this.activeBankId.set(bankId);
    await this.loadBankQuestions(bankId);
  }

  private async loadBankQuestions(bankId: string): Promise<void> {
    this.poolLoading.set(true);
    try {
      const page = await firstValueFrom(this.api.listBankQuestions(bankId, { limit: 200 }));
      this.bankQuestions.set(
        page.data.map((row) => ({
          id: row.id,
          prompt: row.translations[0]?.prompt ?? row.id,
        })),
      );
    } catch (error: unknown) {
      this.errorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    } finally {
      this.poolLoading.set(false);
    }
  }

  togglePoolQuestion(questionId: string, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    this.selectedPoolIds.update((ids) => {
      if (checked) {
        return ids.includes(questionId) ? ids : [...ids, questionId];
      }
      return ids.filter((id) => id !== questionId);
    });
  }

  async savePool(): Promise<void> {
    const current = this.test();
    if (!current || !this.isEditable() || !this.canSavePool()) {
      return;
    }
    this.poolSaving.set(true);
    this.errorKey.set(null);
    try {
      const detail = await firstValueFrom(
        this.api.replaceTestPool(current.id, { questionIds: this.selectedPoolIds() }),
      );
      // `detail` reopens `rejected` --> `draft` on this same write (see `isEditable`'s and
      // `latestReview`'s doc comments) — pushing it back into `test` is what surfaces that
      // reopen in the UI (submit button reappears, editable gates reflect the real status).
      this.test.set(detail);
      this.latestReview.set(detail.latestReview);
      const ids = detail.pool.map((entry) => entry.questionId);
      this.selectedPoolIds.set(ids);
      this.poolHydratedKnown.set(true);
      if (ids.length > 0) {
        this.poolEverNonEmptySinceHydrated.set(true);
      }
      this.writePoolCache(current.id, ids);
    } catch (error: unknown) {
      this.errorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    } finally {
      this.poolSaving.set(false);
    }
  }

  async submitForReview(): Promise<void> {
    const current = this.test();
    if (!current || current.status !== 'draft') {
      return;
    }
    this.submitting.set(true);
    this.errorKey.set(null);
    try {
      const updated = await firstValueFrom(this.api.submitTest(current.id));
      this.test.set(updated);
    } catch (error: unknown) {
      this.errorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    } finally {
      this.submitting.set(false);
    }
  }
}
