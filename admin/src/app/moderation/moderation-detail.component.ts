import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatRadioModule } from '@angular/material/radio';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import {
  MODERATION_TARGET_TYPES,
  type ModerationDetailItem,
  type ModerationQueueItem,
  type ModerationTargetType,
} from '@knowhub/contracts';

import { knowhubApiErrorCode } from '../api/knowhub-api-error';
import { ContentDiffViewComponent } from './content-diff-view.component';
import { computeContentDiff, type ContentDiffResult } from './content-diff.util';
import { ModerationApiService, type RejectDecision } from './moderation-api.service';
import { ModerationDetailViewComponent } from './moderation-detail-view.component';
import { ModerationQueueStore } from './moderation-queue-store.service';
import { trimmedMinLength } from './trimmed-min-length.validator';

/** Safety cap for `searchQueuePage`'s sequential cursor walk — see its doc comment. */
const MAX_QUEUE_SEARCH_PAGES = 200;

/**
 * Decision view for one queue item, plus its full detail (`GET
 * /moderation/{targetType}/{id}`, Phase 7 T4c) and, for `content`, the revision diff.
 *
 * There is no `GET /moderation/queue/{id}` single-item read, so the queue-row fields at
 * the top of the screen (`title`/`locale`/`authorId`/`submittedAt`/`revisionNo`) still
 * come from `ModerationQueueStore`'s cache — falling back, when the cache is cold (direct
 * link or refresh), to walking the queue's cursor pages (filtered by `targetType`)
 * sequentially until the row turns up or the queue is exhausted; see `searchQueuePage`.
 * The type-appropriate FULL detail below it (`ModerationDetailViewComponent`) is a
 * separate fetch keyed on the same `targetType`/`targetId`, independent of whether the
 * queue-row lookup above hits cache or has to page-walk.
 */
@Component({
  selector: 'app-moderation-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    ReactiveFormsModule,
    RouterLink,
    TranslocoPipe,
    ContentDiffViewComponent,
    ModerationDetailViewComponent,
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressSpinnerModule,
    MatRadioModule,
  ],
  template: `
    <a routerLink="/moderation" class="mb-4 inline-block text-sm text-gray-600 hover:underline">
      {{ 'moderation.backToQueue' | transloco }}
    </a>

    @if (itemLoading()) {
      <mat-spinner diameter="32" />
    } @else if (decided(); as review) {
      <mat-card class="p-4">
        <p role="status">
          {{ 'moderation.detail.success.' + review.decision | transloco }}
        </p>
      </mat-card>
    } @else if (item(); as row) {
      <mat-card class="mb-6 p-4">
        <h1 class="mb-3 text-xl font-semibold">{{ row.title }}</h1>
        <dl class="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
          <dt class="text-gray-500">{{ 'moderation.detail.targetType' | transloco }}</dt>
          <dd>{{ 'moderation.targetType.' + row.targetType | transloco }}</dd>
          <dt class="text-gray-500">{{ 'moderation.detail.authorId' | transloco }}</dt>
          <dd>{{ row.authorId }}</dd>
          <dt class="text-gray-500">{{ 'moderation.detail.submittedAt' | transloco }}</dt>
          <dd>{{ row.submittedAt | date: 'medium' }}</dd>
          <dt class="text-gray-500">{{ 'moderation.detail.revisionNo' | transloco }}</dt>
          <dd>{{ row.revisionNo ?? ('moderation.detail.revisionNoNone' | transloco) }}</dd>
        </dl>
      </mat-card>

      @if (detailLoading()) {
        <mat-spinner diameter="24" />
      } @else if (detail(); as fullDetail) {
        <app-moderation-detail-view [detail]="fullDetail" />
      } @else if (detailErrorKey()) {
        <p class="mb-6 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
          {{ detailErrorKey()! | transloco }}
        </p>
      }

      @if (row.targetType === 'content') {
        @if (diffLoading()) {
          <mat-spinner diameter="24" />
        } @else if (diffResult(); as diff) {
          <app-content-diff-view [diff]="diff" />
        } @else if (diffUnavailable()) {
          <p class="mb-6 text-sm text-gray-600">{{ 'moderation.diff.unavailable' | transloco }}</p>
        } @else if (diffErrorKey()) {
          <p class="mb-6 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
            {{ diffErrorKey()! | transloco }}
          </p>
        }
      }

      @if (decisionErrorKey()) {
        <p
          class="mb-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
          role="alert"
        >
          {{ decisionErrorKey()! | transloco }}
        </p>
      }

      <div class="flex flex-wrap gap-4">
        <mat-card class="p-4">
          <button
            mat-flat-button
            color="primary"
            type="button"
            [disabled]="deciding()"
            (click)="approve(row)"
          >
            {{ 'moderation.detail.approve' | transloco }}
          </button>
        </mat-card>

        <mat-card class="max-w-md p-4">
          <form class="flex flex-col gap-3" [formGroup]="rejectForm" (ngSubmit)="reject(row)">
            <mat-radio-group formControlName="decision" class="flex flex-col gap-1">
              <mat-radio-button value="rejected">
                {{ 'moderation.detail.decisionRejected' | transloco }}
              </mat-radio-button>
              <mat-radio-button value="changes_requested">
                {{ 'moderation.detail.decisionChangesRequested' | transloco }}
              </mat-radio-button>
            </mat-radio-group>

            <mat-form-field appearance="outline">
              <mat-label>{{ 'moderation.detail.reason' | transloco }}</mat-label>
              <textarea matInput formControlName="reason" rows="3"></textarea>
              @if (reasonControl.invalid && reasonControl.touched) {
                <mat-error>{{ 'moderation.detail.reasonTooShort' | transloco }}</mat-error>
              }
            </mat-form-field>

            <button
              mat-stroked-button
              color="warn"
              type="submit"
              [disabled]="rejectForm.invalid || deciding()"
            >
              {{ 'moderation.detail.reject' | transloco }}
            </button>
          </form>
        </mat-card>
      </div>
    } @else {
      <p class="text-gray-600">{{ 'moderation.detail.notFoundInCache' | transloco }}</p>
    }
  `,
})
export class ModerationDetailComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(ModerationApiService);
  private readonly store = inject(ModerationQueueStore);
  private readonly destroyRef = inject(DestroyRef);

  readonly item = signal<ModerationQueueItem | null>(null);
  readonly itemLoading = signal(true);
  readonly decided = signal<{ decision: string } | null>(null);
  readonly deciding = signal(false);
  readonly decisionErrorKey = signal<string | null>(null);

  readonly detail = signal<ModerationDetailItem | null>(null);
  readonly detailLoading = signal(false);
  readonly detailErrorKey = signal<string | null>(null);

  readonly diffLoading = signal(false);
  readonly diffResult = signal<ContentDiffResult | null>(null);
  readonly diffUnavailable = signal(false);
  readonly diffErrorKey = signal<string | null>(null);

  readonly rejectForm = new FormGroup({
    reason: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, trimmedMinLength(10)],
    }),
    decision: new FormControl<RejectDecision>('rejected', { nonNullable: true }),
  });

  get reasonControl(): FormControl<string> {
    return this.rejectForm.controls.reason;
  }

  constructor() {
    this.loadItem();
  }

  approve(row: ModerationQueueItem): void {
    if (this.deciding()) {
      return;
    }
    this.deciding.set(true);
    this.decisionErrorKey.set(null);
    this.api
      .approve(row.targetType, row.targetId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (review) => this.onDecided(row, review.decision),
        error: (error: unknown) => this.onDecisionError(error),
      });
  }

  reject(row: ModerationQueueItem): void {
    if (this.deciding() || this.rejectForm.invalid) {
      this.rejectForm.markAllAsTouched();
      return;
    }
    this.deciding.set(true);
    this.decisionErrorKey.set(null);
    const { reason, decision } = this.rejectForm.getRawValue();
    this.api
      .reject(row.targetType, row.targetId, { reason, decision })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (review) => this.onDecided(row, review.decision),
        error: (error: unknown) => this.onDecisionError(error),
      });
  }

  private onDecided(row: ModerationQueueItem, decision: string): void {
    this.store.remove(row.targetType, row.targetId);
    this.decided.set({ decision });
    this.deciding.set(false);
  }

  private onDecisionError(error: unknown): void {
    this.decisionErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
    this.deciding.set(false);
  }

  private loadItem(): void {
    const params = this.route.snapshot.paramMap;
    const targetTypeRaw = params.get('targetType') ?? '';
    const targetId = params.get('targetId') ?? '';
    const targetType = MODERATION_TARGET_TYPES.find((t) => t === targetTypeRaw);

    if (!targetType || !targetId) {
      this.itemLoading.set(false);
      return;
    }

    const cached = this.store.find(targetType, targetId);
    if (cached) {
      this.applyItem(cached);
      return;
    }

    // Cold cache (direct link / refresh) — there is no single-item read, so walk the
    // queue's cursor pages (filtered by `targetType`) sequentially until the row turns
    // up or the queue is exhausted. A backlog can span many pages; stopping after page
    // one would wrongly tell a moderator on a bookmarked link that a still-pending item
    // "may already have been decided" when it is simply further down the list.
    this.searchQueuePage(targetType, targetId, undefined, 0);
  }

  /**
   * Sequential cursor walk over `GET /moderation/queue?targetType=…` looking for one
   * `targetId`, page by page — each request depends on the previous page's `nextCursor`,
   * so this cannot be parallelised. `MAX_QUEUE_SEARCH_PAGES` bounds it defensively
   * against a server bug that returns `hasMore: true` forever; at the default page size
   * that already covers a far larger in-review backlog than this MVP expects.
   */
  private searchQueuePage(
    targetType: ModerationTargetType,
    targetId: string,
    cursor: string | undefined,
    pageCount: number,
  ): void {
    if (pageCount >= MAX_QUEUE_SEARCH_PAGES) {
      this.itemLoading.set(false);
      return;
    }
    this.api
      .getQueue({ targetType, cursor })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.store.put(page.data);
          const found = page.data.find((row) => row.targetId === targetId);
          if (found) {
            this.applyItem(found);
            return;
          }
          if (page.meta.hasMore && page.meta.nextCursor) {
            this.searchQueuePage(targetType, targetId, page.meta.nextCursor, pageCount + 1);
            return;
          }
          this.itemLoading.set(false);
        },
        error: () => {
          this.itemLoading.set(false);
        },
      });
  }

  private applyItem(row: ModerationQueueItem): void {
    this.item.set(row);
    this.itemLoading.set(false);
    this.loadDetail(row.targetType, row.targetId);
    if (row.targetType === 'content') {
      this.loadDiff(row.targetId);
    }
  }

  private loadDetail(targetType: ModerationTargetType, targetId: string): void {
    this.detailLoading.set(true);
    this.detailErrorKey.set(null);
    this.api
      .getDetail(targetType, targetId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (fullDetail) => {
          this.detail.set(fullDetail);
          this.detailLoading.set(false);
        },
        error: (error: unknown) => {
          this.detailLoading.set(false);
          this.detailErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
        },
      });
  }

  private loadDiff(contentId: string): void {
    this.diffLoading.set(true);
    this.diffUnavailable.set(false);
    this.diffErrorKey.set(null);
    this.api
      .getContentDiff(contentId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          this.diffResult.set(computeContentDiff(response.live, response.pending));
          this.diffLoading.set(false);
        },
        error: (error: unknown) => {
          this.diffLoading.set(false);
          if (error instanceof HttpErrorResponse && error.status === 404) {
            // Documented "nothing to diff" case (docs/05-API.md § Moderation) — a
            // first-time submission has no `content_revisions` snapshot to compare
            // against, not an error.
            this.diffUnavailable.set(true);
            return;
          }
          this.diffErrorKey.set(`errors.${knowhubApiErrorCode(error)}`);
        },
      });
  }
}
