import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { type I18nLocale } from '@knowhub/i18n';

import { AssessmentAuthoringApiService } from '../../api/assessment-authoring-api.service';
import { knowhubApiErrorCode } from '../../api/knowhub-api-error';
import { TaxonomyApiService } from '../../api/taxonomy-api.service';

@Component({
  selector: 'app-assessment-banks-mine',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ReactiveFormsModule, TranslocoPipe],
  template: `
    <header class="mb-8 flex flex-wrap items-center justify-between gap-3">
      <div>
        <a routerLink="/author/assessment/tests" class="text-sm text-slate-600 hover:underline">
          {{ 'assessmentEditor.testsLink' | transloco }}
        </a>
        <h1 class="text-3xl font-semibold">{{ 'assessmentEditor.banksTitle' | transloco }}</h1>
        <p class="text-slate-600">{{ 'assessmentEditor.banksSubtitle' | transloco }}</p>
      </div>
    </header>

    <section class="mb-8 rounded-xl border border-slate-200 bg-white p-4">
      <h2 class="mb-3 text-lg font-medium">{{ 'assessmentEditor.newBankHeading' | transloco }}</h2>
      @if (createErrorKey()) {
        <p class="mb-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
          {{ createErrorKey()! | transloco }}
        </p>
      }
      <form
        class="flex flex-wrap items-end gap-3"
        [formGroup]="createForm"
        (ngSubmit)="createBank()"
      >
        <label class="block min-w-[12rem] flex-1 space-y-1">
          <span class="text-sm font-medium">{{ 'assessmentEditor.bankName' | transloco }}</span>
          <input
            type="text"
            class="w-full rounded border border-slate-300 px-3 py-2"
            formControlName="name"
          />
        </label>
        <label class="block min-w-[12rem] space-y-1">
          <span class="text-sm font-medium">{{ 'assessmentEditor.category' | transloco }}</span>
          <select
            class="w-full rounded border border-slate-300 px-3 py-2"
            formControlName="categoryId"
          >
            @for (cat of categories(); track cat.id) {
              <option [value]="cat.id">{{ cat.name }}</option>
            }
          </select>
        </label>
        <button
          type="submit"
          class="rounded bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-50"
          [disabled]="createForm.invalid || creating()"
        >
          {{ 'assessmentEditor.createBank' | transloco }}
        </button>
      </form>
    </section>

    @if (loading()) {
      <p class="text-slate-600">{{ 'content.loading' | transloco }}</p>
    } @else if (errorKey()) {
      <p class="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
        {{ errorKey()! | transloco }}
      </p>
    } @else if (banks().length === 0) {
      <p class="text-slate-600">{{ 'assessmentEditor.banksEmpty' | transloco }}</p>
    } @else {
      <ul class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
        @for (bank of banks(); track bank.id) {
          <li class="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
            <p class="font-medium text-slate-900">{{ bank.name }}</p>
            <a
              [routerLink]="['/author/assessment/banks', bank.id]"
              class="text-sm font-medium text-slate-900 hover:underline"
            >
              {{ 'assessmentEditor.manageBank' | transloco }}
            </a>
          </li>
        }
      </ul>
    }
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
