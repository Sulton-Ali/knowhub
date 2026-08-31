import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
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

const STATUS_CHIP_TOKENS: Record<TeacherApplicationStatus, string> = {
  pending:
    'border-[var(--kh-status-in-review-border)] bg-[var(--kh-status-in-review-bg)] text-[var(--kh-status-in-review-text)]',
  verified:
    'border-[var(--kh-status-published-border)] bg-[var(--kh-status-published-bg)] text-[var(--kh-status-published-text)]',
  rejected:
    'border-[var(--kh-status-rejected-border)] bg-[var(--kh-status-rejected-bg)] text-[var(--kh-status-rejected-text)]',
};
const STATUS_DOT_TOKENS: Record<TeacherApplicationStatus, string> = {
  pending: 'bg-[var(--kh-status-in-review-dot)]',
  verified: 'bg-[var(--kh-status-published-dot)]',
  rejected: 'bg-[var(--kh-status-rejected-dot)]',
};

const ERROR_BANNER_CLASS =
  'rounded-[var(--kh-radius-control)] border border-[var(--kh-status-rejected-border)] bg-[var(--kh-status-rejected-bg)] px-3 py-2 text-[var(--kh-text-sm)] text-[var(--kh-status-rejected-text)]';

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
 *
 * Restyled to the design system (Phase 7.5 C5, `docs/06-ROADMAP.md`) — breadcrumb, title +
 * status chip + meta row, a two-column layout (detail on the left, a decision rail on the
 * right), mirroring `ModerationDetailComponent`'s canonical detail layout. Angular
 * Material is dropped, same posture as every other C2–C4 restyle. Decision logic,
 * validation and API calls are unchanged — this is a pure restyle.
 */
@Component({
  selector: 'app-teacher-application-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, ReactiveFormsModule, RouterLink, TranslocoPipe],
  template: `
    <nav class="mb-4 flex items-center gap-2 text-[13px] text-[var(--kh-color-text-2)]">
      <a
        routerLink="/people/applications"
        class="inline-flex items-center gap-[6px] font-medium text-[var(--kh-color-accent)] hover:text-[var(--kh-color-accent-hover)]"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          aria-hidden="true"
        >
          <path d="M10 3 L5 8 L10 13"></path>
        </svg>
        {{ 'teacherApplications.backToList' | transloco }}
      </a>
      <span class="text-[var(--kh-color-border-strong)]">/</span>
      <span>{{ 'teacherApplications.detail.heading' | transloco }}</span>
    </nav>

    @if (itemLoading()) {
      <div class="flex justify-center py-16">
        <div
          class="h-8 w-8 animate-spin rounded-full border-2 border-[var(--kh-color-border)] border-t-[var(--kh-color-accent)]"
          role="status"
        ></div>
      </div>
    } @else if (decided(); as status) {
      <div
        class="rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] p-4 shadow-[var(--kh-shadow-sm)]"
      >
        <p role="status">{{ 'teacherApplications.detail.success.' + status | transloco }}</p>
      </div>
    } @else if (item(); as row) {
      <div class="mb-5 flex flex-col gap-2">
        <div class="flex flex-wrap items-center gap-3">
          <h1 class="text-[var(--kh-text-xl)] font-semibold tracking-[-0.01em]">
            {{ 'teacherApplications.detail.heading' | transloco }}
          </h1>
          <span [class]="statusChipClass(row.status)">
            <span [class]="'h-[6px] w-[6px] rounded-full ' + statusDotClass(row.status)"></span>
            {{ 'teacherApplications.status.' + row.status | transloco }}
          </span>
        </div>
        <div class="flex flex-wrap items-center gap-4 text-[13px] text-[var(--kh-color-text-2)]">
          <span>{{ 'teacherApplications.detail.applicant' | transloco }}: {{ row.userId }}</span>
          <span style="font-family: var(--kh-font-mono)">
            {{ 'teacherApplications.detail.submittedAt' | transloco }}:
            {{ row.createdAt | date: 'MMM d, HH:mm' }}
          </span>
        </div>
      </div>

      <div class="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div
          class="flex min-w-0 flex-col gap-4 rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] p-5 shadow-[var(--kh-shadow-sm)]"
        >
          <dl class="grid grid-cols-1 gap-4 text-[14px] sm:grid-cols-2">
            <div>
              <dt class="mb-1 text-[12px] text-[var(--kh-color-text-3)]">
                {{ 'teacherApplications.detail.motivation' | transloco }}
              </dt>
              <dd class="whitespace-pre-wrap">{{ row.motivation }}</dd>
            </div>
            <div>
              <dt class="mb-1 text-[12px] text-[var(--kh-color-text-3)]">
                {{ 'teacherApplications.detail.credentials' | transloco }}
              </dt>
              <dd class="whitespace-pre-wrap">{{ row.credentials }}</dd>
            </div>
            <div class="sm:col-span-2">
              <dt class="mb-1 text-[12px] text-[var(--kh-color-text-3)]">
                {{ 'teacherApplications.detail.subjects' | transloco }}
              </dt>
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
            </div>
          </dl>
        </div>

        <div class="flex flex-col gap-4">
          @if (decisionErrorKey()) {
            <p [class]="ERROR_BANNER_CLASS" role="alert">{{ decisionErrorKey()! | transloco }}</p>
          }

          @if (row.status === 'pending') {
            <div
              class="flex flex-col gap-[14px] rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] p-5 shadow-[var(--kh-shadow-sm)]"
            >
              <div class="text-[14px] font-semibold">
                {{ 'teacherApplications.detail.heading' | transloco }}
              </div>

              <button
                type="button"
                class="h-10 cursor-pointer rounded-[var(--kh-radius-control)] bg-[var(--kh-color-accent)] text-[14px] font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
                [disabled]="deciding()"
                (click)="approve(row)"
              >
                {{ 'teacherApplications.detail.approve' | transloco }}
              </button>

              <div class="flex items-center gap-[10px]">
                <div class="h-px flex-1 bg-[var(--kh-color-border)]"></div>
                <span class="text-[12px] text-[var(--kh-color-text-3)]">{{
                  'moderation.detail.or' | transloco
                }}</span>
                <div class="h-px flex-1 bg-[var(--kh-color-border)]"></div>
              </div>

              <form
                class="flex flex-col gap-[10px]"
                [formGroup]="rejectForm"
                (ngSubmit)="reject(row)"
              >
                <div class="flex flex-col gap-[6px]">
                  <textarea
                    formControlName="reason"
                    rows="4"
                    [attr.aria-label]="'teacherApplications.detail.reason' | transloco"
                    [placeholder]="'teacherApplications.detail.reason' | transloco"
                    class="min-h-[96px] resize-y rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] px-3 py-[10px] text-[14px] text-[var(--kh-color-ink)]"
                  ></textarea>
                  @if (reasonControl.invalid && reasonControl.touched) {
                    <p class="text-[12px] text-[var(--kh-status-rejected-text)]">
                      {{ 'teacherApplications.detail.reasonTooShort' | transloco }}
                    </p>
                  }
                </div>

                <button
                  type="submit"
                  class="h-[38px] cursor-pointer rounded-[var(--kh-radius-control)] border border-[var(--kh-status-rejected-border)] bg-[var(--kh-color-surface)] text-[14px] font-medium text-[var(--kh-status-rejected-text)] disabled:cursor-not-allowed disabled:opacity-60"
                  [disabled]="rejectForm.invalid || deciding()"
                >
                  {{ 'teacherApplications.detail.reject' | transloco }}
                </button>
              </form>
            </div>
          }
        </div>
      </div>
    } @else {
      <p class="text-[13px] text-[var(--kh-color-text-2)]">
        {{ 'teacherApplications.detail.notFoundInCache' | transloco }}
      </p>
    }
  `,
})
export class TeacherApplicationDetailComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(TeacherApplicationsApiService);
  private readonly store = inject(TeacherApplicationsStore);
  private readonly subjectsApi = inject(TeacherApplicationSubjectsService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly ERROR_BANNER_CLASS = ERROR_BANNER_CLASS;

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

  protected statusChipClass(status: TeacherApplicationStatus): string {
    return `inline-flex items-center gap-[6px] rounded-[var(--kh-radius-chip)] border px-[10px] py-[3px] text-[12px] font-medium ${STATUS_CHIP_TOKENS[status]}`;
  }

  protected statusDotClass(status: TeacherApplicationStatus): string {
    return STATUS_DOT_TOKENS[status];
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
