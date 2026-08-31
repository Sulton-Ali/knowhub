import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { type I18nLocale } from '@knowhub/i18n';

import { AssessmentAuthoringApiService } from '../../api/assessment-authoring-api.service';
import { knowhubApiErrorCode } from '../../api/knowhub-api-error';
import { TaxonomyApiService } from '../../api/taxonomy-api.service';

/**
 * `/author/assessment/banks` — question bank list + inline create form. Lighter retoken
 * pass (phase-7.5/D6b): markup and classes only, no change to the create/list flow
 * (`AssessmentAuthoringApiService#listBanks`/`#createBank`).
 */
@Component({
  selector: 'app-assessment-banks-mine',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ReactiveFormsModule, TranslocoPipe],
  template: `
    <div class="mx-auto flex max-w-4xl flex-col gap-6">
      <header class="flex flex-col gap-1">
        <a
          routerLink="/author/assessment/tests"
          class="w-fit text-sm font-medium text-accent hover:text-accent-hover"
        >
          {{ 'assessmentEditor.testsLink' | transloco }}
        </a>
        <h1 class="text-2xl font-semibold tracking-tight text-ink">
          {{ 'assessmentEditor.banksTitle' | transloco }}
        </h1>
        <p class="text-[13px] text-muted">{{ 'assessmentEditor.banksSubtitle' | transloco }}</p>
      </header>

      <section
        class="flex flex-col gap-3 rounded-card border border-border bg-surface p-5 shadow-card"
      >
        <h2 class="text-lg font-semibold text-ink">
          {{ 'assessmentEditor.newBankHeading' | transloco }}
        </h2>
        @if (createErrorKey()) {
          <p class="rounded-card border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
            {{ createErrorKey()! | transloco }}
          </p>
        }
        <form
          class="flex flex-wrap items-end gap-3"
          [formGroup]="createForm"
          (ngSubmit)="createBank()"
        >
          <label class="flex min-w-[12rem] flex-1 flex-col gap-1.5">
            <span class="text-sm font-medium text-ink">{{
              'assessmentEditor.bankName' | transloco
            }}</span>
            <input
              type="text"
              class="w-full rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
              formControlName="name"
            />
          </label>
          <label class="flex min-w-[12rem] flex-col gap-1.5">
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
            class="inline-flex h-9 items-center rounded-control bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
            [disabled]="createForm.invalid || creating()"
          >
            {{ 'assessmentEditor.createBank' | transloco }}
          </button>
        </form>
      </section>

      @if (loading()) {
        <p class="text-sm text-muted">{{ 'content.loading' | transloco }}</p>
      } @else if (errorKey()) {
        <p class="rounded-card border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
          {{ errorKey()! | transloco }}
        </p>
      } @else if (banks().length === 0) {
        <div
          class="flex flex-col items-center gap-3 rounded-card border border-border bg-surface px-6 py-16 text-center shadow-card"
          data-testid="assessment-banks-mine-empty"
        >
          <div class="flex h-10 w-10 items-center justify-center rounded-full bg-accent-subtle">
            <svg
              width="20"
              height="20"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              class="text-accent"
              aria-hidden="true"
            >
              <path
                d="M4.5 3.5c0-.8.7-1.5 1.5-1.5h5l4 4v10.5c0 .8-.7 1.5-1.5 1.5h-7.5c-.8 0-1.5-.7-1.5-1.5Z"
              />
              <path d="M11 2v4h4" />
            </svg>
          </div>
          <p class="text-sm font-semibold text-ink">
            {{ 'assessmentEditor.banksEmpty' | transloco }}
          </p>
          <p class="text-[13px] text-muted">{{ 'assessmentEditor.banksEmptyHint' | transloco }}</p>
        </div>
      } @else {
        <div class="overflow-hidden rounded-card border border-border bg-surface shadow-card">
          <div
            class="grid grid-cols-[2fr_auto] items-center gap-3 border-b border-border bg-page px-4 py-2.5 text-[12px] font-medium tracking-wide text-muted uppercase"
          >
            <div>{{ 'assessmentEditor.columns.name' | transloco }}</div>
            <div></div>
          </div>
          <ul class="divide-y divide-border">
            @for (bank of banks(); track bank.id) {
              <li class="grid grid-cols-[2fr_auto] items-center gap-3 px-4 py-3.5 text-sm">
                <p class="truncate font-medium text-ink">{{ bank.name }}</p>
                <a
                  [routerLink]="['/author/assessment/banks', bank.id]"
                  class="text-right text-sm font-medium text-accent hover:text-accent-hover"
                >
                  {{ 'assessmentEditor.manageBank' | transloco }}
                </a>
              </li>
            }
          </ul>
        </div>
      }
    </div>
  `,
})
export class AssessmentBanksMineComponent {
  private readonly api = inject(AssessmentAuthoringApiService);
  private readonly taxonomy = inject(TaxonomyApiService);
  private readonly transloco = inject(TranslocoService);

  readonly banks = signal<{ id: string; name: string }[]>([]);
  readonly categories = signal<{ id: string; name: string }[]>([]);
  readonly loading = signal(true);
  readonly errorKey = signal<string | null>(null);
  readonly creating = signal(false);
  readonly createErrorKey = signal<string | null>(null);

  readonly createForm = new FormGroup({
    name: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    categoryId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
  });

  constructor() {
    void this.bootstrap();
  }

  private async bootstrap(): Promise<void> {
    try {
      const locale = this.transloco.getActiveLang() as I18nLocale;
      const [cats, page] = await Promise.all([
        firstValueFrom(this.taxonomy.listCategories(locale)),
        firstValueFrom(this.api.listBanks({ limit: 50 })),
      ]);
      this.categories.set(cats.data.map((row) => ({ id: row.id, name: row.name })));
      if (cats.data[0]) {
        this.createForm.controls.categoryId.setValue(cats.data[0].id);
      }
      this.banks.set(page.data.map((row) => ({ id: row.id, name: row.name })));
    } catch (error: unknown) {
      this.errorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    } finally {
      this.loading.set(false);
    }
  }

  async createBank(): Promise<void> {
    if (this.createForm.invalid) {
      return;
    }
    this.creating.set(true);
    this.createErrorKey.set(null);
    try {
      const value = this.createForm.getRawValue();
      const bank = await firstValueFrom(
        this.api.createBank({ name: value.name, categoryId: value.categoryId }),
      );
      this.banks.update((rows) => [{ id: bank.id, name: bank.name }, ...rows]);
      this.createForm.controls.name.reset('');
    } catch (error: unknown) {
      this.createErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    } finally {
      this.creating.set(false);
    }
  }
}
