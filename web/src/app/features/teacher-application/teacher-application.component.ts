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

/** Status chip tint — exact hex from `DesignSystem.dc.html` § Status. `pending`/`verified`
 * are not one of the mockup's five content statuses, but read the same way visually: a
 * pending application is "awaiting review" (the `in_review` tint) and a verified one is
 * "approved" (the `published` tint). Mirrored per-page, same as the three `*-mine`
 * list pages — no shared web util exists across `author/**` feature directories yet. */
const CHIP_BASE =
  'inline-flex w-fit items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium';

const STATUS_CHIP: Record<MeTeacherApplication['status'], string> = {
  pending: `${CHIP_BASE} border-[#fedf89] bg-[#fffaeb] text-[#b54708]`,
  verified: `${CHIP_BASE} border-[#abefc6] bg-[#ecfdf3] text-[#067647]`,
  rejected: `${CHIP_BASE} border-[#fecdca] bg-[#fef3f2] text-[#b42318]`,
};
const STATUS_DOT: Record<MeTeacherApplication['status'], string> = {
  pending: '#f79009',
  verified: '#17b26a',
  rejected: '#f04438',
};

/**
 * `/apply-to-teach` (docs/05-API.md § Moderation — `POST`/`GET /me/teacher-application`,
 * P7-T20). Any authenticated user, `teacherApplicationSessionGuard`-gated. Combines the
 * apply form and the status view on one page: a `pending`/`verified` application hides the
 * form (nothing left to submit while pending; already holds the thing being applied for),
 * a `rejected` one shows the rejection banner (same treatment as
 * `ContentEditorComponent#rejectionBanner`) followed by the form again, since the API
 * allows re-applying once the caller is no longer `pending` or `verified`.
 *
 * `subjectIds` (`applyTeacherRequestSchema`) are `categories.id` values — owner ruling,
 * 2026-08-30, P7-T20 (`docs/04-DATA-MODEL.md` § 1, `docs/05-API.md` § Moderation's
 * `POST /me/teacher-application` paragraph). `teacher_applications.subject_ids` carries no
 * FK by original design, so this form sources the picker from the public `GET /categories`
 * tree (top-level nodes only, same as `AssessmentTestEditorComponent`'s `categoryId`
 * picker) rather than a dedicated "subjects" endpoint, which does not exist.
 */
@Component({
  selector: 'app-teacher-application',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, TranslocoPipe, DatePipe],
  template: `
    <div class="mx-auto flex max-w-lg flex-col gap-6">
      <header class="flex flex-col gap-1">
        <a
          routerLink="/profile"
          class="w-fit text-sm font-medium text-accent hover:text-accent-hover"
        >
          {{ 'teacherApplication.backToProfile' | transloco }}
        </a>
        <h1 class="mt-1 text-2xl font-semibold tracking-tight text-ink">
          {{ 'teacherApplication.title' | transloco }}
        </h1>
        <p class="text-[13px] text-muted">{{ 'teacherApplication.subtitle' | transloco }}</p>
      </header>

      @if (loading()) {
        <p class="text-sm text-muted">{{ 'content.loading' | transloco }}</p>
      } @else if (loadErrorCode()) {
        <p
          class="rounded-card border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
          data-testid="teacher-application-load-error"
        >
          {{ 'errors.' + loadErrorCode() | transloco }}
        </p>
      } @else {
        @if (application(); as app) {
          @if (app.status === 'pending') {
            <div
              class="flex flex-col gap-2 rounded-card border border-border bg-surface px-5 py-4 shadow-card"
              data-testid="teacher-application-status-pending"
            >
              <span class="w-fit" [class]="STATUS_CHIP.pending">
                <span
                  class="mr-1.5 inline-block h-1.5 w-1.5 rounded-full"
                  [style.backgroundColor]="STATUS_DOT.pending"
                ></span>
                {{ 'teacherApplication.status.pending' | transloco }}
              </span>
              @if (justSubmitted()) {
                <p class="text-sm text-ink" data-testid="teacher-application-success">
                  {{ 'teacherApplication.success' | transloco }}
                </p>
              }
              <p class="text-xs text-faint">
                {{ 'teacherApplication.submittedAtLabel' | transloco }}
                {{ app.createdAt | date: 'mediumDate' }}
              </p>
            </div>
          } @else if (app.status === 'verified') {
            <div
              class="flex flex-col gap-2 rounded-card border border-border bg-surface px-5 py-4 shadow-card"
              data-testid="teacher-application-status-verified"
            >
              <span class="w-fit" [class]="STATUS_CHIP.verified">
                <span
                  class="mr-1.5 inline-block h-1.5 w-1.5 rounded-full"
                  [style.backgroundColor]="STATUS_DOT.verified"
                ></span>
                {{ 'teacherApplication.status.verified' | transloco }}
              </span>
              <p class="text-sm text-muted">
                {{ 'teacherApplication.alreadyVerified' | transloco }}
              </p>
            </div>
          } @else {
            <div
              class="flex flex-col gap-2 rounded-card border border-red-200 bg-red-50 px-5 py-4"
              data-testid="teacher-application-rejection-banner"
            >
              <span
                class="w-fit"
                [class]="STATUS_CHIP.rejected"
                data-testid="teacher-application-rejection-status"
              >
                <span
                  class="mr-1.5 inline-block h-1.5 w-1.5 rounded-full"
                  [style.backgroundColor]="STATUS_DOT.rejected"
                ></span>
                {{ 'teacherApplication.status.rejected' | transloco }}
              </span>
              @if (app.reason) {
                <p class="text-sm text-red-900" data-testid="teacher-application-rejection-reason">
                  {{ app.reason }}
                </p>
              }
              @if (app.reviewedAt) {
                <p class="text-xs text-red-700" data-testid="teacher-application-rejection-date">
                  {{ 'teacherApplication.decidedAtLabel' | transloco }}
                  {{ app.reviewedAt | date: 'mediumDate' }}
                </p>
              }
              <p class="text-sm text-red-900">{{ 'teacherApplication.reapplyHint' | transloco }}</p>
            </div>
          }
        }

        @if (showForm()) {
          <form
            class="flex flex-col gap-4 rounded-card border border-border bg-surface p-5 shadow-card"
            [formGroup]="form"
            (ngSubmit)="submit()"
            data-testid="teacher-application-form"
          >
            <label class="flex flex-col gap-1.5">
              <span class="text-sm font-medium text-ink">{{
                'teacherApplication.form.motivationLabel' | transloco
              }}</span>
              <textarea
                rows="4"
                class="w-full rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                formControlName="motivation"
                data-testid="teacher-application-motivation"
              ></textarea>
            </label>
            <label class="flex flex-col gap-1.5">
              <span class="text-sm font-medium text-ink">{{
                'teacherApplication.form.credentialsLabel' | transloco
              }}</span>
              <textarea
                rows="4"
                class="w-full rounded-control border border-border px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                formControlName="credentials"
                data-testid="teacher-application-credentials"
              ></textarea>
            </label>

            <fieldset class="flex flex-col gap-2">
              <legend class="text-sm font-medium text-ink">
                {{ 'teacherApplication.form.subjectsLabel' | transloco }}
              </legend>
              @if (categoriesLoading()) {
                <p class="text-sm text-muted">{{ 'content.loading' | transloco }}</p>
              } @else if (categoriesErrorCode()) {
                <p class="text-sm text-red-900">
                  {{ 'errors.' + categoriesErrorCode() | transloco }}
                </p>
              } @else if (subjects().length === 0) {
                <p class="text-sm text-muted">
                  {{ 'teacherApplication.form.subjectsEmpty' | transloco }}
                </p>
              } @else {
                @for (subject of subjects(); track subject.id) {
                  <label class="flex items-center gap-2 text-sm text-ink">
                    <input
                      type="checkbox"
                      class="h-4 w-4 rounded border-border accent-accent"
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
                class="rounded-card border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
                data-testid="teacher-application-submit-error"
              >
                {{ 'errors.' + submitErrorCode() | transloco }}
              </p>
            }

            <button
              type="submit"
              class="inline-flex h-9 w-fit items-center rounded-control bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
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
    </div>
  `,
})
export class TeacherApplicationComponent {
  private readonly api = inject(TeacherApplicationApiService);
  private readonly taxonomy = inject(TaxonomyApiService);
  private readonly transloco = inject(TranslocoService);

  readonly STATUS_CHIP = STATUS_CHIP;
  readonly STATUS_DOT = STATUS_DOT;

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
