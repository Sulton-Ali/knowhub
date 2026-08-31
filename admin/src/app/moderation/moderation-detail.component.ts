import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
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
import { targetTypeChipClass } from './target-type-chip.util';
import { trimmedMinLength } from './trimmed-min-length.validator';

/** Safety cap for `searchQueuePage`'s sequential cursor walk — see its doc comment. */
const MAX_QUEUE_SEARCH_PAGES = 200;

const RADIO_ROW_BASE =
  'flex cursor-pointer items-center gap-[10px] rounded-[var(--kh-radius-control)] border px-3 py-[10px] text-[14px]';
const RADIO_ROW_SELECTED = 'border-[var(--kh-color-accent)] bg-[var(--kh-color-accent-subtle)]';
const RADIO_ROW_UNSELECTED = 'border-[var(--kh-color-border-strong)]';

const ERROR_BANNER_CLASS =
  'rounded-[var(--kh-radius-control)] border border-[var(--kh-status-rejected-border)] bg-[var(--kh-status-rejected-bg)] px-3 py-2 text-[var(--kh-text-sm)] text-[var(--kh-status-rejected-text)]';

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
 *
 * Restyled to `AdminModerationDetail.dc.html` (Phase 7.5 C2): breadcrumb, title + status
 * chip + meta row, a two-column layout (detail/diff on the left, the decision rail on the
 * right). Every row in this component is, by construction, `status = 'in_review'` — that
 * is what makes it a member of `GET /moderation/queue` in the first place — so the status
 * chip next to the title is a fixed `in_review` render, not a value read off `detail()`.
 * No "Side by side / Pending only" diff toggle and no History card: neither exists to
 * restyle (see `ContentDiffViewComponent`'s and this file's own doc comments) — adding
 * either would be new behavior, out of a restyle task's scope.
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
  ],
  template: `
    <nav class="mb-4 flex items-center gap-2 text-[13px] text-[var(--kh-color-text-2)]">
      <a
        routerLink="/moderation"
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
        {{ 'moderation.backToQueue' | transloco }}
      </a>
      <span class="text-[var(--kh-color-border-strong)]">/</span>
      <span>{{ 'moderation.detail.breadcrumbCurrent' | transloco }}</span>
    </nav>

    @if (itemLoading()) {
      <div class="flex justify-center py-16">
        <div
          class="h-8 w-8 animate-spin rounded-full border-2 border-[var(--kh-color-border)] border-t-[var(--kh-color-accent)]"
          role="status"
        ></div>
      </div>
    } @else if (decided(); as review) {
      <div
        class="rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] p-4 shadow-[var(--kh-shadow-sm)]"
      >
        <p role="status">
          {{ 'moderation.detail.success.' + review.decision | transloco }}
        </p>
      </div>
    } @else if (item(); as row) {
      <div class="mb-5 flex flex-col gap-2">
        <div class="flex flex-wrap items-center gap-3">
          <h1 class="text-[var(--kh-text-xl)] font-semibold tracking-[-0.01em]">{{ row.title }}</h1>
          <span
            class="inline-flex items-center gap-[6px] rounded-[var(--kh-radius-chip)] border border-[var(--kh-status-in-review-border)] bg-[var(--kh-status-in-review-bg)] px-[10px] py-[3px] text-[12px] font-medium text-[var(--kh-status-in-review-text)]"
          >
            <span class="h-[6px] w-[6px] rounded-full bg-[var(--kh-status-in-review-dot)]"></span>
            {{ 'moderation.detailView.status.in_review' | transloco }}
          </span>
        </div>
        <div class="flex flex-wrap items-center gap-4 text-[13px] text-[var(--kh-color-text-2)]">
          <span [class]="typeChipClass(row.targetType)">
            {{ 'moderation.targetType.' + row.targetType | transloco }}
          </span>
          <span>{{ 'moderation.detail.authorId' | transloco }}: {{ row.authorId }}</span>
          <span style="font-family: var(--kh-font-mono)">
            {{ 'moderation.detail.submittedAt' | transloco }}:
            {{ row.submittedAt | date: 'MMM d, HH:mm' }}
          </span>
          <span style="font-family: var(--kh-font-mono)">
            {{ 'moderation.detail.revisionNo' | transloco }}:
            {{ row.revisionNo ?? ('moderation.detail.revisionNoNone' | transloco) }}
          </span>
        </div>
      </div>

      <div class="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div class="flex min-w-0 flex-col gap-4">
          @if (detailLoading()) {
            <div class="flex justify-center py-8">
              <div
                class="h-6 w-6 animate-spin rounded-full border-2 border-[var(--kh-color-border)] border-t-[var(--kh-color-accent)]"
                role="status"
              ></div>
            </div>
          } @else if (detail()) {
            <app-moderation-detail-view [detail]="detail()!" />
          } @else if (detailErrorKey()) {
            <p [class]="ERROR_BANNER_CLASS">{{ detailErrorKey()! | transloco }}</p>
          }

          @if (row.targetType === 'content') {
            @if (diffLoading()) {
              <div class="flex justify-center py-8">
                <div
                  class="h-6 w-6 animate-spin rounded-full border-2 border-[var(--kh-color-border)] border-t-[var(--kh-color-accent)]"
                  role="status"
                ></div>
              </div>
            } @else if (diffResult(); as diff) {
              <app-content-diff-view [diff]="diff" />
            } @else if (diffUnavailable()) {
              <p class="text-[13px] text-[var(--kh-color-text-2)]">
                {{ 'moderation.diff.unavailable' | transloco }}
              </p>
            } @else if (diffErrorKey()) {
              <p [class]="ERROR_BANNER_CLASS">{{ diffErrorKey()! | transloco }}</p>
            }
          }
        </div>

        <div class="flex flex-col gap-4">
          @if (decisionErrorKey()) {
            <p [class]="ERROR_BANNER_CLASS" role="alert">{{ decisionErrorKey()! | transloco }}</p>
          }

          <div
            class="flex flex-col gap-[14px] rounded-[var(--kh-radius-card)] border border-[var(--kh-color-border)] bg-[var(--kh-color-surface)] p-5 shadow-[var(--kh-shadow-sm)]"
          >
            <div class="text-[14px] font-semibold">
              {{ 'moderation.detail.decisionHeading' | transloco }}
            </div>

            <button
              type="button"
              class="h-10 cursor-pointer rounded-[var(--kh-radius-control)] bg-[var(--kh-color-accent)] text-[14px] font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
              [disabled]="deciding()"
              (click)="approve(row)"
            >
              {{ 'moderation.detail.approve' | transloco }}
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
              <label [class]="radioRowClass('rejected')">
                <input
                  type="radio"
                  name="decision"
                  formControlName="decision"
                  value="rejected"
                  class="sr-only"
                />
                {{ 'moderation.detail.decisionRejected' | transloco }}
              </label>
              <label [class]="radioRowClass('changes_requested')">
                <input
                  type="radio"
                  name="decision"
                  formControlName="decision"
                  value="changes_requested"
                  class="sr-only"
                />
                {{ 'moderation.detail.decisionChangesRequested' | transloco }}
              </label>

              <div class="flex flex-col gap-[6px]">
                <textarea
                  formControlName="reason"
                  rows="4"
                  [attr.aria-label]="'moderation.detail.reason' | transloco"
                  class="min-h-[96px] resize-y rounded-[var(--kh-radius-control)] border border-[var(--kh-color-border-strong)] px-3 py-[10px] text-[14px] text-[var(--kh-color-ink)]"
                ></textarea>
                <div class="flex justify-between text-[12px] text-[var(--kh-color-text-3)]">
                  <span>{{ 'moderation.detail.reasonHelper' | transloco }}</span>
                  <span style="font-family: var(--kh-font-mono)">
                    {{ 'moderation.detail.reasonMinChars' | transloco }}
                  </span>
                </div>
                @if (reasonControl.invalid && reasonControl.touched) {
                  <p class="text-[12px] text-[var(--kh-status-rejected-text)]">
                    {{ 'moderation.detail.reasonTooShort' | transloco }}
                  </p>
                }
              </div>

              <button
                type="submit"
                class="h-[38px] cursor-pointer rounded-[var(--kh-radius-control)] border border-[var(--kh-status-rejected-border)] bg-[var(--kh-color-surface)] text-[14px] font-medium text-[var(--kh-status-rejected-text)] disabled:cursor-not-allowed disabled:opacity-60"
                [disabled]="rejectForm.invalid || deciding()"
              >
                {{ 'moderation.detail.sendDecision' | transloco }}
              </button>
            </form>
          </div>
        </div>
      </div>
    } @else {
      <p class="text-[13px] text-[var(--kh-color-text-2)]">
        {{ 'moderation.detail.notFoundInCache' | transloco }}
      </p>
    }
  `,
})
export class ModerationDetailComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(ModerationApiService);
  private readonly store = inject(ModerationQueueStore);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly ERROR_BANNER_CLASS = ERROR_BANNER_CLASS;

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

  /** Drives `radioRowClass()` — a signal so the selected radio's styling reacts to a
   * click regardless of change-detection timing, the same way any other signal read
   * would in this zoneless app (`provideZonelessChangeDetection()`). */
  private readonly decisionValue = toSignal(this.rejectForm.controls.decision.valueChanges, {
    initialValue: this.rejectForm.controls.decision.value,
  });

  get reasonControl(): FormControl<string> {
    return this.rejectForm.controls.reason;
  }

  constructor() {
    this.loadItem();
  }

  protected typeChipClass(type: ModerationTargetType): string {
    return targetTypeChipClass(type);
  }

  protected radioRowClass(value: RejectDecision): string {
    return `${RADIO_ROW_BASE} ${this.decisionValue() === value ? RADIO_ROW_SELECTED : RADIO_ROW_UNSELECTED}`;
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
