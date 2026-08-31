import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import type { TestAuthoringItem } from '@knowhub/contracts';
import { firstValueFrom } from 'rxjs';

import { AssessmentAuthoringApiService } from '../../api/assessment-authoring-api.service';
import { knowhubApiErrorCode } from '../../api/knowhub-api-error';

/** Status chip tint — exact hex from `DesignSystem.dc.html` § Status, mirrored per-page
 * (no shared web util exists across `author/**` feature directories yet — see task report). */
const CHIP_BASE =
  'inline-flex w-fit items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium';

interface StatusChip {
  pill: string;
  dot: string | null;
}

const STATUS_CHIP: Record<TestAuthoringItem['status'], StatusChip> = {
  draft: { pill: `${CHIP_BASE} border-[#e4e7ec] bg-[#f1f3f6] text-[#475467]`, dot: '#98a2b3' },
  in_review: { pill: `${CHIP_BASE} border-[#fedf89] bg-[#fffaeb] text-[#b54708]`, dot: '#f79009' },
  published: { pill: `${CHIP_BASE} border-[#abefc6] bg-[#ecfdf3] text-[#067647]`, dot: '#17b26a' },
  rejected: { pill: `${CHIP_BASE} border-[#fecdca] bg-[#fef3f2] text-[#b42318]`, dot: '#f04438' },
  archived: { pill: `${CHIP_BASE} border-[#e4e7ec] bg-[#f1f3f6] text-[#475467]`, dot: null },
};

/**
 * `/author/assessment/tests` — teacher's own test list. Lighter retoken pass
 * (phase-7.5/D6b): markup and classes only, no change to `listTests` or the
 * `status === 'draft' || 'rejected'` edit-link gate.
 */
@Component({
  selector: 'app-assessment-tests-mine',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe],
  template: `
    <div class="mx-auto flex max-w-4xl flex-col gap-6">
      <header class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-col gap-1">
          <a
            routerLink="/author/assessment/banks"
            class="w-fit text-sm font-medium text-accent hover:text-accent-hover"
          >
            {{ 'assessmentEditor.banksLink' | transloco }}
          </a>
          <h1 class="text-2xl font-semibold tracking-tight text-ink">
            {{ 'assessmentEditor.testsTitle' | transloco }}
          </h1>
          <p class="text-[13px] text-muted">{{ 'assessmentEditor.testsSubtitle' | transloco }}</p>
        </div>
        <a
          routerLink="/author/assessment/tests/new"
          class="inline-flex h-9 items-center rounded-control bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover"
        >
          {{ 'assessmentEditor.newTest' | transloco }}
        </a>
      </header>

      @if (loading()) {
        <p class="text-sm text-muted">{{ 'content.loading' | transloco }}</p>
      } @else if (errorKey()) {
        <p class="rounded-card border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
          {{ errorKey()! | transloco }}
        </p>
      } @else if (tests().length === 0) {
        <div
          class="flex flex-col items-center gap-3 rounded-card border border-border bg-surface px-6 py-16 text-center shadow-card"
          data-testid="assessment-tests-mine-empty"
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
            {{ 'assessmentEditor.testsEmpty' | transloco }}
          </p>
          <p class="text-[13px] text-muted">{{ 'assessmentEditor.testsEmptyHint' | transloco }}</p>
        </div>
      } @else {
        <div class="overflow-hidden rounded-card border border-border bg-surface shadow-card">
          <div
            class="grid grid-cols-[2fr_1fr_auto] items-center gap-3 border-b border-border bg-page px-4 py-2.5 text-[12px] font-medium tracking-wide text-muted uppercase"
          >
            <div>{{ 'assessmentEditor.columns.name' | transloco }}</div>
            <div>{{ 'assessmentEditor.columns.status' | transloco }}</div>
            <div></div>
          </div>
          <ul class="divide-y divide-border">
            @for (test of tests(); track test.id) {
              <li class="grid grid-cols-[2fr_1fr_auto] items-center gap-3 px-4 py-3.5 text-sm">
                <div class="min-w-0">
                  <p class="truncate font-medium text-ink">{{ primaryTitle(test) }}</p>
                  <p class="text-xs text-faint">
                    {{ 'assessmentEditor.sampleCount' | transloco: { count: test.questionCount } }}
                  </p>
                </div>
                <span [class]="STATUS_CHIP[test.status].pill">
                  @if (STATUS_CHIP[test.status].dot) {
                    <span
                      class="h-1.5 w-1.5 rounded-full"
                      [style.backgroundColor]="STATUS_CHIP[test.status].dot"
                    ></span>
                  }
                  {{ 'assessmentEditor.status.' + test.status | transloco }}
                </span>
                <div class="text-right">
                  @if (test.status === 'draft' || test.status === 'rejected') {
                    <a
                      [routerLink]="['/author/assessment/tests', test.id, 'edit']"
                      class="text-sm font-medium text-accent hover:text-accent-hover"
                    >
                      {{ 'assessmentEditor.editTest' | transloco }}
                    </a>
                  }
                </div>
              </li>
            }
          </ul>
        </div>
      }
    </div>
  `,
})
export class AssessmentTestsMineComponent {
  private readonly api = inject(AssessmentAuthoringApiService);

  readonly STATUS_CHIP = STATUS_CHIP;

  readonly tests = signal<
    {
      id: string;
      status: TestAuthoringItem['status'];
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
