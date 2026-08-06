import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import type { QuestionAuthoringListItem } from '@knowhub/contracts';
import { I18N_LOCALES, type I18nLocale } from '@knowhub/i18n';
import { firstValueFrom } from 'rxjs';

import { AssessmentAuthoringApiService } from '../../api/assessment-authoring-api.service';
import { knowhubApiErrorCode } from '../../api/knowhub-api-error';

@Component({
  selector: 'app-assessment-question-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ReactiveFormsModule, TranslocoPipe],
  template: `
    <header class="mb-6">
      <a [routerLink]="backLink()" class="text-sm text-slate-600 hover:underline">
        {{ 'assessmentEditor.backToBank' | transloco }}
      </a>
      <h1 class="text-2xl font-semibold">
        {{
          (mode() === 'create'
            ? 'assessmentEditor.newQuestionTitle'
            : 'assessmentEditor.editQuestionTitle'
          ) | transloco
        }}
      </h1>
    </header>

    <div class="mb-4 flex gap-2 border-b border-slate-200">
      @for (loc of locales; track loc) {
        <button
          type="button"
          class="border-b-2 px-3 py-2 text-sm font-medium"
          [class.border-slate-900]="activeLocale() === loc"
          [class.border-transparent]="activeLocale() !== loc"
          (click)="switchLocale(loc)"
        >
          {{ 'common.languageSwitcher.' + loc | transloco }}
        </button>
      }
    </div>

    @if (errorKey()) {
      <p class="mb-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
        {{ errorKey()! | transloco }}
      </p>
    }

    <form class="max-w-xl space-y-4" [formGroup]="form" (ngSubmit)="save()">
      <label class="block space-y-1">
        <span class="text-sm font-medium">{{ 'assessmentEditor.fields.prompt' | transloco }}</span>
        <textarea
          rows="3"
          class="w-full rounded border border-slate-300 px-3 py-2"
          formControlName="prompt"
        ></textarea>
      </label>
      <label class="block space-y-1">
        <span class="text-sm font-medium">{{
          'assessmentEditor.fields.explanation' | transloco
        }}</span>
        <textarea
          rows="2"
          class="w-full rounded border border-slate-300 px-3 py-2"
          formControlName="explanation"
        ></textarea>
      </label>

      @if (mode() === 'create') {
        <fieldset class="space-y-2 rounded border border-slate-200 p-3">
          <legend class="text-sm font-medium">
            {{ 'assessmentEditor.fields.options' | transloco }}
          </legend>
          <label class="block space-y-1">
            <span class="text-sm">{{ 'assessmentEditor.optionA' | transloco }}</span>
            <input
              type="text"
              class="w-full rounded border border-slate-300 px-3 py-2"
              formControlName="optionA"
            />
          </label>
          <label class="block space-y-1">
            <span class="text-sm">{{ 'assessmentEditor.optionB' | transloco }}</span>
            <input
              type="text"
              class="w-full rounded border border-slate-300 px-3 py-2"
              formControlName="optionB"
            />
          </label>
          <label class="flex items-center gap-2 text-sm">
            <input type="radio" formControlName="correctOption" [value]="0" />
            {{ 'assessmentEditor.correctIsA' | transloco }}
          </label>
          <label class="flex items-center gap-2 text-sm">
            <input type="radio" formControlName="correctOption" [value]="1" />
            {{ 'assessmentEditor.correctIsB' | transloco }}
          </label>
        </fieldset>
      }

      <button
        type="submit"
        class="rounded bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-50"
        [disabled]="saving() || form.invalid"
      >
        {{ 'assessmentEditor.saveQuestion' | transloco }}
      </button>
    </form>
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
