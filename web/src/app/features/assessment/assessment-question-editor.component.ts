import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import type { QuestionAuthoringListItem } from '@knowhub/contracts';
import { I18N_LOCALES, type I18nLocale } from '@knowhub/i18n';
import { firstValueFrom } from 'rxjs';

import { AssessmentAuthoringApiService } from '../../api/assessment-authoring-api.service';
import { knowhubApiErrorCode } from '../../api/knowhub-api-error';

/**
 * `/author/assessment/banks/:bankId/questions/new` and
 * `/author/assessment/questions/:questionId/edit` — single-choice question create/edit
 * form. Lighter retoken pass (phase-7.5/D6b): markup and classes only, no change to the
 * create/patch flow or the (create-mode-only) two-option correct-answer marking.
 */
@Component({
  selector: 'app-assessment-question-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ReactiveFormsModule, TranslocoPipe],
  template: `
    <div class="mx-auto flex max-w-xl flex-col gap-6">
      <header class="flex flex-col gap-1">
        <a
          [routerLink]="backLink()"
          class="w-fit text-sm font-medium text-accent hover:text-accent-hover"
        >
          {{ 'assessmentEditor.backToBank' | transloco }}
        </a>
        <h1 class="text-2xl font-semibold tracking-tight text-ink">
          {{
            (mode() === 'create'
              ? 'assessmentEditor.newQuestionTitle'
              : 'assessmentEditor.editQuestionTitle'
            ) | transloco
          }}
        </h1>
      </header>

      @if (errorKey()) {
        <p class="rounded-card border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
          {{ errorKey()! | transloco }}
        </p>
      }

      <section
        class="flex flex-col gap-4 rounded-card border border-border bg-surface p-5 shadow-card"
      >
        <div class="flex gap-1 border-b border-border">
          @for (loc of locales; track loc) {
            <button
              type="button"
              class="border-b-2 px-3 py-2 text-sm font-medium"
              [class.border-accent]="activeLocale() === loc"
              [class.text-ink]="activeLocale() === loc"
              [class.border-transparent]="activeLocale() !== loc"
              [class.text-muted]="activeLocale() !== loc"
              (click)="switchLocale(loc)"
            >
              {{ 'common.languageSwitcher.' + loc | transloco }}
            </button>
          }
        </div>

        <form class="flex flex-col gap-4" [formGroup]="form" (ngSubmit)="save()">
          <label class="flex flex-col gap-1.5">
            <span class="text-sm font-medium text-ink">{{
              'assessmentEditor.fields.prompt' | transloco
            }}</span>
            <textarea
              rows="3"
              class="w-full rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
              formControlName="prompt"
            ></textarea>
          </label>
          <label class="flex flex-col gap-1.5">
            <span class="text-sm font-medium text-ink">{{
              'assessmentEditor.fields.explanation' | transloco
            }}</span>
            <textarea
              rows="2"
              class="w-full rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
              formControlName="explanation"
            ></textarea>
          </label>

          @if (mode() === 'create') {
            <fieldset class="flex flex-col gap-2 rounded-control border border-border p-3">
              <legend class="text-sm font-medium text-ink">
                {{ 'assessmentEditor.fields.options' | transloco }}
              </legend>
              <label class="flex flex-col gap-1.5">
                <span class="text-sm text-muted">{{ 'assessmentEditor.optionA' | transloco }}</span>
                <input
                  type="text"
                  class="w-full rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                  formControlName="optionA"
                />
              </label>
              <label class="flex flex-col gap-1.5">
                <span class="text-sm text-muted">{{ 'assessmentEditor.optionB' | transloco }}</span>
                <input
                  type="text"
                  class="w-full rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                  formControlName="optionB"
                />
              </label>
              <label class="flex items-center gap-2 text-sm text-ink">
                <input
                  type="radio"
                  class="h-4 w-4 border-border accent-accent"
                  formControlName="correctOption"
                  [value]="0"
                />
                {{ 'assessmentEditor.correctIsA' | transloco }}
              </label>
              <label class="flex items-center gap-2 text-sm text-ink">
                <input
                  type="radio"
                  class="h-4 w-4 border-border accent-accent"
                  formControlName="correctOption"
                  [value]="1"
                />
                {{ 'assessmentEditor.correctIsB' | transloco }}
              </label>
            </fieldset>
          }

          <button
            type="submit"
            class="inline-flex h-9 w-fit items-center rounded-control bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
            [disabled]="saving() || form.invalid"
          >
            {{ 'assessmentEditor.saveQuestion' | transloco }}
          </button>
        </form>
      </section>
    </div>
  `,
})
export class AssessmentQuestionEditorComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(AssessmentAuthoringApiService);

  readonly locales = I18N_LOCALES;
  readonly activeLocale = signal<I18nLocale>('uz');
  readonly mode = signal<'create' | 'edit'>('create');
  readonly bankId = signal('');
  readonly questionId = signal<string | null>(null);
  readonly saving = signal(false);
  readonly errorKey = signal<string | null>(null);

  private readonly localePrompts = new Map<I18nLocale, { prompt: string; explanation: string }>();

  readonly form = new FormGroup({
    prompt: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    explanation: new FormControl('', { nonNullable: true }),
    optionA: new FormControl('', { nonNullable: true }),
    optionB: new FormControl('', { nonNullable: true }),
    correctOption: new FormControl<0 | 1>(0, { nonNullable: true }),
  });

  constructor() {
    const navigation = this.router.currentNavigation();
    const state = navigation?.extras.state as
      { questionListItem?: QuestionAuthoringListItem; bankId?: string } | undefined;

    const bankFromRoute = this.route.snapshot.paramMap.get('bankId');
    const questionId = this.route.snapshot.paramMap.get('questionId');

    if (questionId) {
      this.mode.set('edit');
      this.questionId.set(questionId);
      const item = state?.questionListItem;
      this.bankId.set(state?.bankId ?? '');
      if (item) {
        for (const tr of item.translations) {
          this.localePrompts.set(tr.locale as I18nLocale, {
            prompt: tr.prompt,
            explanation: tr.explanation ?? '',
          });
        }
      }
    } else if (bankFromRoute) {
      this.mode.set('create');
      this.bankId.set(bankFromRoute);
      this.form.controls.optionA.addValidators(Validators.required);
      this.form.controls.optionB.addValidators(Validators.required);
    }

    this.syncFormFromLocale(this.activeLocale());
  }

  backLink(): string[] {
    const id = this.bankId();
    return id ? ['/author/assessment/banks', id] : ['/author/assessment/banks'];
  }

  switchLocale(locale: I18nLocale): void {
    this.persistActiveLocaleDraft();
    this.activeLocale.set(locale);
    this.syncFormFromLocale(locale);
  }

  private syncFormFromLocale(locale: I18nLocale): void {
    const draft = this.localePrompts.get(locale);
    this.form.patchValue(
      {
        prompt: draft?.prompt ?? '',
        explanation: draft?.explanation ?? '',
      },
      { emitEvent: false },
    );
  }

  private persistActiveLocaleDraft(): void {
    const locale = this.activeLocale();
    const value = this.form.getRawValue();
    this.localePrompts.set(locale, {
      prompt: value.prompt,
      explanation: value.explanation,
    });
  }

  async save(): Promise<void> {
    this.persistActiveLocaleDraft();
    this.saving.set(true);
    this.errorKey.set(null);

    const translations = I18N_LOCALES.map((locale) => {
      const row = this.localePrompts.get(locale);
      return {
        locale,
        prompt: row?.prompt?.trim() ?? '',
        explanation: row?.explanation?.trim() ? row.explanation.trim() : undefined,
      };
    }).filter((tr) => tr.prompt.length > 0);

    if (translations.length === 0) {
      this.errorKey.set('errors.VALIDATION_FAILED');
      this.saving.set(false);
      return;
    }

    try {
      if (this.mode() === 'create') {
        const value = this.form.getRawValue();
        const loc = this.activeLocale();
        const optionText = (text: string) => [{ locale: loc, text }];
        await firstValueFrom(
          this.api.createQuestion(this.bankId(), {
            type: 'single_choice',
            difficulty: 'medium',
            points: 1,
            translations,
            options: [
              {
                sortOrder: 0,
                isCorrect: value.correctOption === 0,
                translations: optionText(value.optionA),
              },
              {
                sortOrder: 1,
                isCorrect: value.correctOption === 1,
                translations: optionText(value.optionB),
              },
            ],
          }),
        );
        await this.router.navigate(['/author/assessment/banks', this.bankId()]);
      } else {
        const id = this.questionId();
        if (!id) {
          return;
        }
        await firstValueFrom(
          this.api.patchQuestion(id, {
            translations: translations.map((tr) => ({
              locale: tr.locale,
              prompt: tr.prompt,
              explanation: tr.explanation ?? null,
            })),
          }),
        );
        await this.router.navigate(this.backLink());
      }
    } catch (error: unknown) {
      this.errorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    } finally {
      this.saving.set(false);
    }
  }
}
