import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { AssessmentAuthoringApiService } from '../../api/assessment-authoring-api.service';
import { knowhubApiErrorCode } from '../../api/knowhub-api-error';

@Component({
  selector: 'app-assessment-tests-mine',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe],
  template: `
    <header class="mb-8 flex flex-wrap items-center justify-between gap-3">
      <div>
        <a routerLink="/author/assessment/banks" class="text-sm text-slate-600 hover:underline">
          {{ 'assessmentEditor.banksLink' | transloco }}
        </a>
        <h1 class="text-3xl font-semibold">{{ 'assessmentEditor.testsTitle' | transloco }}</h1>
      </div>
      <a
        routerLink="/author/assessment/tests/new"
        class="rounded bg-slate-900 px-4 py-2 text-sm text-white"
      >
        {{ 'assessmentEditor.newTest' | transloco }}
      </a>
    </header>

    @if (loading()) {
      <p class="text-slate-600">{{ 'content.loading' | transloco }}</p>
    } @else if (errorKey()) {
      <p class="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
        {{ errorKey()! | transloco }}
      </p>
    } @else if (tests().length === 0) {
      <p class="text-slate-600">{{ 'assessmentEditor.testsEmpty' | transloco }}</p>
    } @else {
      <ul class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
        @for (test of tests(); track test.id) {
          <li class="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
            <div>
              <p class="font-medium">{{ primaryTitle(test) }}</p>
              <p class="text-xs text-slate-500">
                {{ 'assessmentEditor.status.' + test.status | transloco }} ·
                {{ 'assessmentEditor.sampleCount' | transloco: { count: test.questionCount } }}
              </p>
            </div>
            @if (test.status === 'draft' || test.status === 'rejected') {
              <a
                [routerLink]="['/author/assessment/tests', test.id, 'edit']"
                class="text-sm font-medium hover:underline"
              >
                {{ 'assessmentEditor.editTest' | transloco }}
              </a>
            }
          </li>
        }
      </ul>
    }
  `,
})
export class AssessmentTestsMineComponent {
  private readonly api = inject(AssessmentAuthoringApiService);

  readonly tests = signal<
    {
      id: string;
      status: string;
      questionCount: number;
      originalLocale: string;
      translations: { locale: string; title: string }[];
    }[]
  >([]);
  readonly loading = signal(true);
  readonly errorKey = signal<string | null>(null);

  constructor() {
    void this.load();
  }

  primaryTitle(test: {
    originalLocale: string;
    translations: { locale: string; title: string }[];
  }): string {
    const original = test.translations.find((tr) => tr.locale === test.originalLocale);
    return original?.title ?? test.translations[0]?.title ?? '—';
  }

  private async load(): Promise<void> {
    try {
      const page = await firstValueFrom(this.api.listTests({ limit: 50 }));
      this.tests.set(page.data);
    } catch (error: unknown) {
      this.errorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    } finally {
      this.loading.set(false);
    }
  }
}
