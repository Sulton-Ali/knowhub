import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import type { TeacherApplication, TeacherApplicationStatus } from '@knowhub/contracts';

import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import { trimmedMinLength } from '../moderation/trimmed-min-length.validator';
import {
  TeacherApplicationSubjectsService,
  type SubjectDisplayItem,
} from './teacher-application-subjects.service';
import { TeacherApplicationsApiService } from './teacher-applications-api.service';
import { TeacherApplicationsStore } from './teacher-applications-store.service';

/** Safety cap for `searchListPage`'s sequential cursor walk — see `ModerationDetailComponent`. */
const MAX_LIST_SEARCH_PAGES = 200;

/**
 * Decision view for one teacher application: `POST /moderation/applications/{id}/decide`
 * with `decision: 'approved' | 'rejected'` (`reason` required, >= 10 trimmed chars, for
 * `rejected`). Mirrors `ModerationDetailComponent` (`../moderation`): there is no
 * `GET /moderation/applications/{id}` single-item read, so the row is read from
 * `TeacherApplicationsStore`'s cache, falling back to a bounded cursor-page walk of the
 * unfiltered list on a cold cache (direct link / refresh).
 *
 * Surfaces `ACCOUNT_NOT_ACTIVE` and `TEACHER_APPLICANT_NOT_ACTIVE` translated, same as
 * every other API error here — `errors.<code>` (docs/05-API.md § Errors).
 */
@Component({
  selector: 'app-teacher-application-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    ReactiveFormsModule,
    RouterLink,
    TranslocoPipe,
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressSpinnerModule,
  ],
  template: `
    <a
      routerLink="/people/applications"
      class="mb-4 inline-block text-sm text-gray-600 hover:underline"
    >
      {{ 'teacherApplications.backToList' | transloco }}
    </a>

    @if (itemLoading()) {
      <mat-spinner diameter="32" />
    } @else if (decided(); as status) {
      <mat-card class="p-4">
        <p role="status">{{ 'teacherApplications.detail.success.' + status | transloco }}</p>
      </mat-card>
    } @else if (item(); as row) {
      <mat-card class="mb-6 p-4">
        <h1 class="mb-3 text-xl font-semibold">
          {{ 'teacherApplications.detail.heading' | transloco }}
        </h1>
        <dl class="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
          <dt class="text-gray-500">{{ 'teacherApplications.detail.applicant' | transloco }}</dt>
          <dd>{{ row.userId }}</dd>
          <dt class="text-gray-500">{{ 'teacherApplications.detail.status' | transloco }}</dt>
          <dd>{{ 'teacherApplications.status.' + row.status | transloco }}</dd>
          <dt class="text-gray-500">{{ 'teacherApplications.detail.submittedAt' | transloco }}</dt>
          <dd>{{ row.createdAt | date: 'medium' }}</dd>
          <dt class="text-gray-500">{{ 'teacherApplications.detail.motivation' | transloco }}</dt>
          <dd class="whitespace-pre-wrap">{{ row.motivation }}</dd>
          <dt class="text-gray-500">{{ 'teacherApplications.detail.credentials' | transloco }}</dt>
          <dd class="whitespace-pre-wrap">{{ row.credentials }}</dd>
          <dt class="text-gray-500">{{ 'teacherApplications.detail.subjects' | transloco }}</dt>
          <dd>
            @if (subjects(); as items) {
              @if (items.length === 0) {
                <span>&mdash;</span>
              } @else {
                @for (item of items; track item.id; let last = $last) {
                  <span>{{
                    item.name ?? ('teacherApplications.detail.subjectUnknown' | transloco)
                  }}</span>
                  @if (!last) {
                    <span>, </span>
                  }
                }
              }
            } @else {
              <span>&mdash;</span>
            }
          </dd>
        </dl>
      </mat-card>

      @if (decisionErrorKey()) {
        <p
          class="mb-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
          role="alert"
        >
          {{ decisionErrorKey()! | transloco }}
        </p>
      }

      @if (row.status === 'pending') {
        <div class="flex flex-wrap gap-4">
          <mat-card class="p-4">
            <button
              mat-flat-button
              color="primary"
              type="button"
              [disabled]="deciding()"
              (click)="approve(row)"
            >
              {{ 'teacherApplications.detail.approve' | transloco }}
            </button>
          </mat-card>

          <mat-card class="max-w-md p-4">
            <form class="flex flex-col gap-3" [formGroup]="rejectForm" (ngSubmit)="reject(row)">
              <mat-form-field appearance="outline">
                <mat-label>{{ 'teacherApplications.detail.reason' | transloco }}</mat-label>
                <textarea matInput formControlName="reason" rows="3"></textarea>
                @if (reasonControl.invalid && reasonControl.touched) {
                  <mat-error>{{
                    'teacherApplications.detail.reasonTooShort' | transloco
                  }}</mat-error>
                }
              </mat-form-field>

              <button
                mat-stroked-button
                color="warn"
                type="submit"
                [disabled]="rejectForm.invalid || deciding()"
              >
                {{ 'teacherApplications.detail.reject' | transloco }}
              </button>
            </form>
          </mat-card>
        </div>
      }
    } @else {
      <p class="text-gray-600">{{ 'teacherApplications.detail.notFoundInCache' | transloco }}</p>
    }
  `,
})
export class TeacherApplicationDetailComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(TeacherApplicationsApiService);
  private readonly store = inject(TeacherApplicationsStore);
  private readonly subjectsApi = inject(TeacherApplicationSubjectsService);
  private readonly destroyRef = inject(DestroyRef);

  readonly item = signal<TeacherApplication | null>(null);
  readonly itemLoading = signal(true);
  readonly decided = signal<TeacherApplicationStatus | null>(null);
  readonly deciding = signal(false);
  readonly decisionErrorKey = signal<string | null>(null);
  /** `null` while the `subjectIds` -> category-name lookup is still in flight. */
  readonly subjects = signal<SubjectDisplayItem[] | null>(null);

  readonly rejectForm = new FormGroup({
    reason: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, trimmedMinLength(10)],
    }),
  });

  get reasonControl(): FormControl<string> {
    return this.rejectForm.controls.reason;
  }

  constructor() {
    this.loadItem();
  }

  approve(row: TeacherApplication): void {
    if (this.deciding()) {
      return;
    }
    this.deciding.set(true);
    this.decisionErrorKey.set(null);
    this.api
      .decide(row.id, { decision: 'approved' })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) => this.onDecided(updated),
        error: (error: unknown) => this.onDecisionError(error),
      });
  }

  reject(row: TeacherApplication): void {
    if (this.deciding() || this.rejectForm.invalid) {
      this.rejectForm.markAllAsTouched();
      return;
    }
    this.deciding.set(true);
    this.decisionErrorKey.set(null);
    const { reason } = this.rejectForm.getRawValue();
    this.api
      .decide(row.id, { decision: 'rejected', reason })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) => this.onDecided(updated),
        error: (error: unknown) => this.onDecisionError(error),
      });
  }

  private onDecided(updated: TeacherApplication): void {
    this.store.put([updated]);
    this.decided.set(updated.status);
    this.deciding.set(false);
  }

  private onDecisionError(error: unknown): void {
    this.decisionErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    this.deciding.set(false);
  }

  private loadItem(): void {
    const id = this.route.snapshot.paramMap.get('id') ?? '';
    if (!id) {
      this.itemLoading.set(false);
      return;
    }

    const cached = this.store.find(id);
    if (cached) {
      this.item.set(cached);
      this.itemLoading.set(false);
      this.resolveSubjects(cached);
      return;
    }

    this.searchListPage(id, undefined, 0);
  }

  private resolveSubjects(row: TeacherApplication): void {
    this.subjectsApi
      .resolveSubjects(row.subjectIds)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((items) => this.subjects.set(items));
  }

  /** Sequential cursor walk over `GET /moderation/applications` — see `ModerationDetailComponent`. */
  private searchListPage(id: string, cursor: string | undefined, pageCount: number): void {
    if (pageCount >= MAX_LIST_SEARCH_PAGES) {
      this.itemLoading.set(false);
      return;
    }
    this.api
      .getApplications({ cursor })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.store.put(page.data);
          const found = page.data.find((row) => row.id === id);
          if (found) {
            this.item.set(found);
            this.itemLoading.set(false);
            this.resolveSubjects(found);
            return;
          }
          if (page.meta.hasMore && page.meta.nextCursor) {
            this.searchListPage(id, page.meta.nextCursor, pageCount + 1);
            return;
          }
          this.itemLoading.set(false);
        },
        error: () => {
          this.itemLoading.set(false);
        },
      });
  }
}
