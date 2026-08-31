import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import type { ImportRowError } from '@knowhub/contracts';
import { firstValueFrom } from 'rxjs';

import { AssessmentAuthoringApiService } from '../../api/assessment-authoring-api.service';
import { knowhubApiErrorCode } from '../../api/knowhub-api-error';

/**
 * `/author/assessment/banks/:id` — bulk import (XLSX/CSV) + question list for one bank.
 * Lighter retoken pass (phase-7.5/D6b): markup and classes only, no change to the
 * import/list flow (`AssessmentAuthoringApiService#importQuestions`/`#listBankQuestions`).
 */
@Component({
  selector: 'app-assessment-bank-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe],
  template: `
    <div class="mx-auto flex max-w-4xl flex-col gap-6">
      <header class="flex flex-col gap-1">
        <a
          routerLink="/author/assessment/banks"
          class="w-fit text-sm font-medium text-accent hover:text-accent-hover"
        >
          {{ 'assessmentEditor.backToBanks' | transloco }}
        </a>
        <h1 class="text-2xl font-semibold tracking-tight text-ink">
          {{ 'assessmentEditor.bankDetailTitle' | transloco }}
        </h1>
      </header>

      <section
        class="flex flex-col gap-3 rounded-card border border-border bg-surface p-5 shadow-card"
      >
        <h2 class="text-lg font-semibold text-ink">
          {{ 'assessmentEditor.importHeading' | transloco }}
        </h2>
        @if (importErrorKey()) {
          <p class="rounded-card border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
            {{ importErrorKey()! | transloco }}
          </p>
        }
        <div class="flex flex-wrap items-center gap-3">
          <button
            type="button"
            class="inline-flex h-9 items-center rounded-control border border-border bg-surface px-4 text-sm font-medium text-ink shadow-card hover:border-accent disabled:opacity-50"
            [disabled]="templateLoading()"
            (click)="downloadTemplate()"
          >
            {{ 'assessmentEditor.downloadTemplate' | transloco }}
          </button>
          <label
            class="inline-flex h-9 cursor-pointer items-center gap-2 rounded-control border border-border bg-surface px-4 text-sm font-medium text-ink shadow-card hover:border-accent"
          >
            {{ 'assessmentEditor.uploadImport' | transloco }}
            <input
              type="file"
              accept=".csv,.xlsx,.xls"
              class="sr-only"
              (change)="onFileSelected($event)"
            />
          </label>
        </div>
        @if (importReport()) {
          <p class="text-sm text-muted">
            {{
              'assessmentEditor.importSummary'
                | transloco: { imported: importReport()!.imported, failed: importReport()!.failed }
            }}
          </p>
          @if (importReport()!.errors.length > 0) {
            <ul
              class="flex flex-col gap-1 rounded-card border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
            >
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

      <div class="flex justify-end">
        <a
          [routerLink]="['/author/assessment/banks', bankId(), 'questions', 'new']"
          class="inline-flex h-9 items-center rounded-control bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover"
        >
          {{ 'assessmentEditor.newQuestion' | transloco }}
        </a>
      </div>

      @if (loading()) {
        <p class="text-sm text-muted">{{ 'content.loading' | transloco }}</p>
      } @else if (errorKey()) {
        <p class="rounded-card border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
          {{ errorKey()! | transloco }}
        </p>
      } @else if (questions().length === 0) {
        <div
          class="flex flex-col items-center gap-3 rounded-card border border-border bg-surface px-6 py-16 text-center shadow-card"
          data-testid="assessment-bank-detail-empty"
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
            {{ 'assessmentEditor.questionsEmpty' | transloco }}
          </p>
          <p class="text-[13px] text-muted">
            {{ 'assessmentEditor.questionsEmptyHint' | transloco }}
          </p>
        </div>
      } @else {
        <div class="overflow-hidden rounded-card border border-border bg-surface shadow-card">
          <div
            class="grid grid-cols-[2fr_auto] items-center gap-3 border-b border-border bg-page px-4 py-2.5 text-[12px] font-medium tracking-wide text-muted uppercase"
          >
            <div>{{ 'assessmentEditor.columns.question' | transloco }}</div>
            <div></div>
          </div>
          <ul class="divide-y divide-border">
            @for (q of questions(); track q.id) {
              <li class="grid grid-cols-[2fr_auto] items-center gap-3 px-4 py-3.5 text-sm">
                <div class="min-w-0">
                  <p class="truncate font-medium text-ink">{{ primaryPrompt(q) }}</p>
                  <p class="text-xs text-faint">{{ q.type }} · {{ q.points }} pt</p>
                </div>
                <a
                  [routerLink]="['/author/assessment/questions', q.id, 'edit']"
                  [state]="{ questionListItem: q, bankId: bankId() }"
                  class="text-right text-sm font-medium text-accent hover:text-accent-hover"
                >
                  {{ 'assessmentEditor.editQuestion' | transloco }}
                </a>
              </li>
            }
          </ul>
        </div>
      }
    </div>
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
