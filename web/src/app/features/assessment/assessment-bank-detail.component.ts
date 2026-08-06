import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import type { ImportRowError } from '@knowhub/contracts';
import { firstValueFrom } from 'rxjs';

import { AssessmentAuthoringApiService } from '../../api/assessment-authoring-api.service';
import { knowhubApiErrorCode } from '../../api/knowhub-api-error';

@Component({
  selector: 'app-assessment-bank-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe],
  template: `
    <header class="mb-6">
      <a routerLink="/author/assessment/banks" class="text-sm text-slate-600 hover:underline">
        {{ 'assessmentEditor.backToBanks' | transloco }}
      </a>
      <h1 class="text-2xl font-semibold">{{ 'assessmentEditor.bankDetailTitle' | transloco }}</h1>
    </header>

    <section class="mb-8 rounded-xl border border-slate-200 bg-white p-4">
      <h2 class="mb-3 text-lg font-medium">{{ 'assessmentEditor.importHeading' | transloco }}</h2>
      @if (importErrorKey()) {
        <p class="mb-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
          {{ importErrorKey()! | transloco }}
        </p>
      }
      <div class="flex flex-wrap items-center gap-3">
        <button
          type="button"
          class="rounded border border-slate-300 px-3 py-2 text-sm"
          [disabled]="templateLoading()"
          (click)="downloadTemplate()"
        >
          {{ 'assessmentEditor.downloadTemplate' | transloco }}
        </button>
        <label class="inline-flex cursor-pointer items-center gap-2 text-sm">
          <input
            type="file"
            accept=".csv,.xlsx,.xls"
            class="text-sm"
            (change)="onFileSelected($event)"
          />
          {{ 'assessmentEditor.uploadImport' | transloco }}
        </label>
      </div>
      @if (importReport()) {
        <p class="mt-3 text-sm text-slate-700">
          {{
            'assessmentEditor.importSummary'
              | transloco: { imported: importReport()!.imported, failed: importReport()!.failed }
          }}
        </p>
        @if (importReport()!.errors.length > 0) {
          <ul class="mt-2 space-y-1 text-sm text-red-900">
            @for (row of importReport()!.errors; track row.row + row.code) {
              <li>
                {{ 'assessmentEditor.importRowLabel' | transloco: { row: row.row } }}
                {{ importRowCodeKey(row) | transloco }}
              </li>
            }
          </ul>
        }
      }
    </section>

    <div class="mb-4 flex justify-end">
      <a
        [routerLink]="['/author/assessment/banks', bankId(), 'questions', 'new']"
        class="rounded bg-slate-900 px-4 py-2 text-sm text-white"
      >
        {{ 'assessmentEditor.newQuestion' | transloco }}
      </a>
    </div>

    @if (loading()) {
      <p class="text-slate-600">{{ 'content.loading' | transloco }}</p>
    } @else if (errorKey()) {
      <p class="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
        {{ errorKey()! | transloco }}
      </p>
    } @else if (questions().length === 0) {
      <p class="text-slate-600">{{ 'assessmentEditor.questionsEmpty' | transloco }}</p>
    } @else {
      <ul class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
        @for (q of questions(); track q.id) {
          <li class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div>
              <p class="font-medium">{{ primaryPrompt(q) }}</p>
              <p class="text-xs text-slate-500">{{ q.type }} · {{ q.points }} pt</p>
            </div>
            <a
              [routerLink]="['/author/assessment/questions', q.id, 'edit']"
              [state]="{ questionListItem: q, bankId: bankId() }"
              class="text-sm font-medium hover:underline"
            >
              {{ 'assessmentEditor.editQuestion' | transloco }}
            </a>
          </li>
        }
      </ul>
    }
  `,
})
export class AssessmentBankDetailComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(AssessmentAuthoringApiService);

  readonly bankId = signal('');
  readonly questions = signal<
    {
      id: string;
      type: string;
      points: number;
      translations: { locale: string; prompt: string }[];
    }[]
  >([]);
  readonly loading = signal(true);
  readonly errorKey = signal<string | null>(null);
  readonly importReport = signal<{
    imported: number;
    failed: number;
    errors: ImportRowError[];
  } | null>(null);
  readonly importErrorKey = signal<string | null>(null);
  readonly templateLoading = signal(false);

  constructor() {
    const bankId = this.route.snapshot.paramMap.get('id');
    if (!bankId) {
      this.errorKey.set('errors.NOT_FOUND');
      this.loading.set(false);
      return;
    }
    this.bankId.set(bankId);
    void this.loadQuestions(bankId);
  }

  importRowCodeKey(row: ImportRowError): string {
    return `assessmentEditor.importCodes.${row.code}`;
  }

  primaryPrompt(q: { translations: { locale: string; prompt: string }[] }): string {
    return q.translations[0]?.prompt ?? q.translations.find((tr) => tr.prompt)?.prompt ?? '—';
  }

  private async loadQuestions(bankId: string): Promise<void> {
    try {
      const page = await firstValueFrom(this.api.listBankQuestions(bankId, { limit: 100 }));
      this.questions.set(page.data);
    } catch (error: unknown) {
      this.errorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    } finally {
      this.loading.set(false);
    }
  }

  async downloadTemplate(): Promise<void> {
    this.templateLoading.set(true);
    try {
      const blob = await firstValueFrom(this.api.downloadImportTemplate(this.bankId()));
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'knowhub-question-import-template.xlsx';
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error: unknown) {
      this.importErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    } finally {
      this.templateLoading.set(false);
    }
  }

  async onFileSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) {
      return;
    }
    this.importErrorKey.set(null);
    try {
      const report = await firstValueFrom(this.api.importQuestions(this.bankId(), file));
      this.importReport.set(report);
      await this.loadQuestions(this.bankId());
    } catch (error: unknown) {
      this.importErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    }
  }
}
