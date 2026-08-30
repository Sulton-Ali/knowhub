import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { type MeTeacherApplication } from '@knowhub/contracts';
import { type I18nLocale } from '@knowhub/i18n';
import { firstValueFrom } from 'rxjs';

import { TaxonomyApiService } from '../../api/taxonomy-api.service';
import { TeacherApplicationApiService } from '../../api/teacher-application-api.service';
import { knowhubApiErrorCode } from '../../api/knowhub-api-error';

type SubjectOption = { id: string; name: string };

/**
 * `/apply-to-teach` (docs/05-API.md § Moderation — `POST`/`GET /me/teacher-application`,
 * P7-T20). Any authenticated user, `teacherApplicationSessionGuard`-gated. Combines the
 * apply form and the status view on one page: a `pending`/`verified` application hides the
 * form (nothing left to submit while pending; already holds the thing being applied for),
 * a `rejected` one shows the rejection banner (same treatment as
 * `ContentEditorComponent#rejectionBanner`) followed by the form again, since the API
 * allows re-applying once the caller is no longer `pending` or `verified`.
 *
 * `subjectIds` (`applyTeacherRequestSchema`) is a `uuid[]` with no FK in the schema
 * (`teacher_applications.subject_ids`, `docs/04-DATA-MODEL.md` § 3) — there is no
 * dedicated "subjects" table or listing endpoint. This form sources the picker from the
 * public `GET /categories` tree (top-level nodes only, same as
 * `AssessmentTestEditorComponent`'s `categoryId` picker), on the assumption that the
 * taxonomy teachers already classify content under is what "subjects" means here. Flagged
 * as an assumption, not a confirmed mapping — see the task report.
 */
@Component({
  selector: 'app-teacher-application',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, TranslocoPipe, DatePipe],
  template: `
    <header class="mb-8">
      <a routerLink="/profile" class="text-sm text-slate-600 hover:underline">
        {{ 'teacherApplication.backToProfile' | transloco }}
      </a>
      <h1 class="mt-2 text-3xl font-semibold">{{ 'teacherApplication.title' | transloco }}</h1>
      <p class="text-slate-600">{{ 'teacherApplication.subtitle' | transloco }}</p>
    </header>

    @if (loading()) {
      <p class="text-slate-600">{{ 'content.loading' | transloco }}</p>
    } @else if (loadErrorCode()) {
      <p
        class="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
        data-testid="teacher-application-load-error"
      >
        {{ 'errors.' + loadErrorCode() | transloco }}
      </p>
    } @else {
      @if (application(); as app) {
        @if (app.status === 'pending') {
          <div
            class="mb-6 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-900"
            data-testid="teacher-application-status-pending"
          >
            <p class="font-semibold">{{ 'teacherApplication.status.pending' | transloco }}</p>
            @if (justSubmitted()) {
              <p class="mt-1" data-testid="teacher-application-success">
                {{ 'teacherApplication.success' | transloco }}
              </p>
            }
            <p class="mt-1 text-xs text-slate-600">
              {{ 'teacherApplication.submittedAtLabel' | transloco }}
              {{ app.createdAt | date: 'mediumDate' }}
            </p>
          </div>
        } @else if (app.status === 'verified') {
          <div
            class="mb-6 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
            data-testid="teacher-application-status-verified"
          >
            <p class="font-semibold">{{ 'teacherApplication.status.verified' | transloco }}</p>
            <p class="mt-1">{{ 'teacherApplication.alreadyVerified' | transloco }}</p>
          </div>
        } @else {
          <div
            class="mb-6 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
            data-testid="teacher-application-rejection-banner"
          >
            <p class="font-semibold" data-testid="teacher-application-rejection-status">
              {{ 'teacherApplication.status.rejected' | transloco }}
            </p>
            @if (app.reason) {
              <p class="mt-1" data-testid="teacher-application-rejection-reason">
                {{ app.reason }}
              </p>
            }
            @if (app.reviewedAt) {
              <p class="mt-1 text-xs text-red-700" data-testid="teacher-application-rejection-date">
                {{ 'teacherApplication.decidedAtLabel' | transloco }}
                {{ app.reviewedAt | date: 'mediumDate' }}
              </p>
            }
            <p class="mt-2 text-sm text-red-900">
              {{ 'teacherApplication.reapplyHint' | transloco }}
            </p>
          </div>
        }
      }

      @if (showForm()) {
        <form
          class="max-w-lg space-y-4"
          [formGroup]="form"
          (ngSubmit)="submit()"
          data-testid="teacher-application-form"
        >
          <label class="block space-y-1">
            <span class="text-sm font-medium">{{
              'teacherApplication.form.motivationLabel' | transloco
            }}</span>
            <textarea
              rows="4"
              class="w-full rounded border border-slate-300 px-3 py-2"
              formControlName="motivation"
              data-testid="teacher-application-motivation"
            ></textarea>
          </label>
          <label class="block space-y-1">
            <span class="text-sm font-medium">{{
              'teacherApplication.form.credentialsLabel' | transloco
            }}</span>
            <textarea
              rows="4"
              class="w-full rounded border border-slate-300 px-3 py-2"
              formControlName="credentials"
              data-testid="teacher-application-credentials"
            ></textarea>
          </label>

          <fieldset class="space-y-2">
            <legend class="text-sm font-medium">
              {{ 'teacherApplication.form.subjectsLabel' | transloco }}
            </legend>
            @if (categoriesLoading()) {
              <p class="text-sm text-slate-600">{{ 'content.loading' | transloco }}</p>
            } @else if (categoriesErrorCode()) {
              <p class="text-sm text-red-900">
                {{ 'errors.' + categoriesErrorCode() | transloco }}
              </p>
            } @else if (subjects().length === 0) {
              <p class="text-sm text-slate-600">
                {{ 'teacherApplication.form.subjectsEmpty' | transloco }}
              </p>
            } @else {
              @for (subject of subjects(); track subject.id) {
                <label class="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    [checked]="isSubjectSelected(subject.id)"
                    (change)="toggleSubject(subject.id)"
                    [attr.data-testid]="'teacher-application-subject-' + subject.id"
                  />
                  {{ subject.name }}
                </label>
              }
            }
          </fieldset>

          @if (submitErrorCode()) {
            <p
              class="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
              data-testid="teacher-application-submit-error"
            >
              {{ 'errors.' + submitErrorCode() | transloco }}
            </p>
          }

          <button
            type="submit"
            class="rounded bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-50"
            [disabled]="!canSubmit()"
            data-testid="teacher-application-submit"
          >
            @if (submitting()) {
              {{ 'teacherApplication.form.submitting' | transloco }}
            } @else {
              {{ 'teacherApplication.form.submit' | transloco }}
            }
          </button>
        </form>
      }
    }
  `,
})
export class TeacherApplicationComponent {
  private readonly api = inject(TeacherApplicationApiService);
  private readonly taxonomy = inject(TaxonomyApiService);
  private readonly transloco = inject(TranslocoService);

  readonly loading = signal(true);
  readonly loadErrorCode = signal<string | null>(null);
  readonly application = signal<MeTeacherApplication | null>(null);
  readonly justSubmitted = signal(false);

  readonly categoriesLoading = signal(true);
  readonly categoriesErrorCode = signal<string | null>(null);
  readonly subjects = signal<SubjectOption[]>([]);
  readonly selectedSubjectIds = signal<string[]>([]);

  readonly submitting = signal(false);
  readonly submitErrorCode = signal<string | null>(null);

  readonly form = new FormGroup({
    motivation: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    credentials: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
  });

  readonly showForm = computed(() => {
    const app = this.application();
    return app === null || app.status === 'rejected';
  });

  /**
   * A plain method, not a `computed()` — `this.form.valid` is a mutable `FormGroup`
   * getter, not a signal, and `AssessmentTestEditorComponent`'s `createForm.invalid ||
   * creating()` template check (`assessment-test-editor.component.ts`) uses the same
   * plain-read pattern for the same reason: a `computed()` here would only track
   * whichever signals it happens to read on its first evaluation. If the form starts
   * invalid (empty), `this.form.valid` short-circuits the `&&` chain before
   * `selectedSubjectIds()`/`submitting()` are ever read, leaving the computed with zero
   * tracked dependencies and permanently stuck at that first `false`.
   */
  canSubmit(): boolean {
    return this.form.valid && this.selectedSubjectIds().length > 0 && !this.submitting();
  }

  constructor() {
    void this.loadApplication();
    void this.loadSubjects();
  }

  private async loadApplication(): Promise<void> {
    try {
      this.application.set(await firstValueFrom(this.api.getMine()));
    } catch (error: unknown) {
      const code = knowhubApiErrorCode(error);
      if (code === 'NOT_FOUND') {
        this.application.set(null);
      } else {
        this.loadErrorCode.set(code);
      }
    } finally {
      this.loading.set(false);
    }
  }

  private async loadSubjects(): Promise<void> {
    try {
      const locale = this.transloco.getActiveLang() as I18nLocale;
      const categories = await firstValueFrom(this.taxonomy.listCategories(locale));
      this.subjects.set(categories.data.map((row) => ({ id: row.id, name: row.name })));
    } catch (error: unknown) {
      this.categoriesErrorCode.set(knowhubApiErrorCode(error));
    } finally {
      this.categoriesLoading.set(false);
    }
  }

  isSubjectSelected(id: string): boolean {
    return this.selectedSubjectIds().includes(id);
  }

  toggleSubject(id: string): void {
    this.selectedSubjectIds.update((prev) =>
      prev.includes(id) ? prev.filter((existing) => existing !== id) : [...prev, id],
    );
  }

  async submit(): Promise<void> {
    if (!this.canSubmit()) {
      return;
    }
    this.submitting.set(true);
    this.submitErrorCode.set(null);
    const raw = this.form.getRawValue();
    try {
      const created = await firstValueFrom(
        this.api.apply({
          motivation: raw.motivation,
          credentials: raw.credentials,
          subjectIds: this.selectedSubjectIds(),
        }),
      );
      this.application.set({
        id: created.id,
        status: created.status,
        reason: created.reason,
        createdAt: created.createdAt,
        reviewedAt: created.reviewedAt,
      });
      this.justSubmitted.set(true);
    } catch (error: unknown) {
      this.submitErrorCode.set(knowhubApiErrorCode(error));
    } finally {
      this.submitting.set(false);
    }
  }
}
