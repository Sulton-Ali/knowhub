import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import {
  TEXT_ANSWER_MAX_LENGTH,
  type AttemptQuestion,
  type AttemptResumeResponse,
} from '@knowhub/contracts';
import { distinctUntilChanged, firstValueFrom, map, switchMap } from 'rxjs';

import { AttemptsApiService } from '../../api/attempts-api.service';
import { knowhubApiErrorCode } from '../../api/knowhub-api-error';
import { createDebouncedAutosave } from '../content-editor/debounced-autosave';
import { recoverLoadError } from '../content/load-stream';
import { TranslationFallbackBannerComponent } from '../content/translation-fallback-banner.component';
import { AnswerSaveQueue, type AnswerDraft } from './answer-save-queue';
import { attemptClockSkewMs, attemptRemainingMs, formatRemaining } from './attempt-clock';
import { redirectToSignIn } from './redirect-to-sign-in';

/** How long typing settles before a `short_answer` draft is queued. */
const TEXT_AUTOSAVE_DELAY_MS = 800;

const COUNTDOWN_TICK_MS = 1_000;

const EMPTY_DRAFT: AnswerDraft = { selectedOptionIds: [], textAnswer: null };

/**
 * Codes that mean the paper is closed and no further write will ever be accepted. Both
 * arrive from the server, never from the countdown: `410` past the deadline, `409` once
 * the attempt is no longer `in_progress` (`docs/05-API.md` § Assessment — taking a test).
 */
const ATTEMPT_CLOSED_CODES: readonly string[] = [
  'ATTEMPT_DEADLINE_PASSED',
  'ATTEMPT_NOT_IN_PROGRESS',
];

/**
 * `/attempts/:attemptId` — take (or resume) a test.
 *
 * Resume is the only load path, including the first render after start: `GET
 * /attempts/{attemptId}` returns the identical frozen paper, in the identical order, with
 * the answers already recorded and the true remaining time. Killing the browser mid-attempt
 * and reopening this URL therefore restores the same paper by construction, not by luck —
 * nothing about the paper is held in client storage.
 *
 * The countdown is display only (see `attempt-clock.ts`). It never gates a write: the
 * server re-checks `deadline_at` on every answer write and on submit, and its verdict —
 * `410 ATTEMPT_DEADLINE_PASSED` — is what closes this screen. When the countdown reaches
 * zero the paper stays editable and submittable on purpose; discarding work, or
 * auto-submitting, would make the device clock decide when a student's exam ends.
 *
 * Nothing here reads or stores `isCorrect`, a correct answer or an explanation. None of
 * those exist before grading, and the submit response's `review` is deliberately dropped
 * rather than cached — the review screen re-reads it from `GET /attempts/{id}/review`.
 */
@Component({
  selector: 'app-take-attempt',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, TranslationFallbackBannerComponent],
  template: `
    @if (loading()) {
      <p class="text-slate-600">{{ 'attempt.loading' | transloco }}</p>
    } @else if (attemptClosedCode(); as closedCode) {
      <section class="mx-auto max-w-xl space-y-4" data-testid="attempt-closed">
        <h1 class="text-2xl font-semibold text-slate-900">
          {{ 'attempt.closedTitle' | transloco }}
        </h1>
        <p class="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          {{ 'errors.' + closedCode | transloco }}
        </p>
        <div class="flex flex-wrap gap-4">
          <a
            [routerLink]="['/attempts', attemptId(), 'review']"
            class="rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white"
          >
            {{ 'attempt.viewResult' | transloco }}
          </a>
          <a routerLink="/" class="px-4 py-2 text-sm font-medium text-slate-700 hover:underline">
            {{ 'common.backHome' | transloco }}
          </a>
        </div>
      </section>
    } @else if (errorCode(); as code) {
      <div class="mx-auto max-w-xl space-y-4">
        <p class="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          {{ 'errors.' + code | transloco }}
        </p>
        <a routerLink="/" class="text-sm font-medium text-slate-700 hover:underline">
          {{ 'common.backHome' | transloco }}
        </a>
      </div>
    } @else if (currentQuestion(); as question) {
      <header class="mb-6 flex flex-wrap items-baseline justify-between gap-3">
        <p class="text-sm font-medium text-slate-600" data-testid="question-counter">
          {{
            'attempt.questionCounter'
              | transloco: { current: currentIndex() + 1, total: questions().length }
          }}
        </p>
        <p class="text-sm font-semibold text-slate-900" data-testid="countdown">
          @if (remainingLabel(); as label) {
            {{ 'attempt.timeRemaining' | transloco }}: {{ label }}
          } @else {
            {{ 'attempt.untimed' | transloco }}
          }
        </p>
      </header>

      @if (timeUp()) {
        <p
          class="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"
          role="status"
          data-testid="time-up"
        >
          {{ 'attempt.timeUp' | transloco }}
        </p>
      }

      <nav class="mb-6" [attr.aria-label]="'attempt.questionNavLabel' | transloco">
        <ol class="flex flex-wrap gap-2">
          @for (q of questions(); track q.attemptQuestionId; let i = $index) {
            <li>
              <button
                type="button"
                class="h-9 w-9 rounded border text-sm font-medium"
                [class.border-slate-900]="i === currentIndex()"
                [class.bg-slate-900]="i === currentIndex()"
                [class.text-white]="i === currentIndex()"
                [class.border-slate-300]="i !== currentIndex()"
                [class.bg-emerald-50]="i !== currentIndex() && isAnswered(q)"
                [attr.aria-current]="i === currentIndex() ? 'true' : null"
                (click)="goTo(i)"
              >
                {{ i + 1 }}
              </button>
            </li>
          }
        </ol>
      </nav>

      <app-translation-fallback-banner [translationFallback]="question.translationFallback" />

      <article class="mb-6 space-y-4">
        <h1 class="text-xl font-semibold text-slate-900">{{ question.prompt }}</h1>
        <p class="text-xs uppercase tracking-wide text-slate-500">
          {{ 'attempt.questionPoints' | transloco: { points: question.pointsPossible } }}
        </p>

        @switch (question.type) {
          @case ('multi_choice') {
            <fieldset class="space-y-2">
              <legend class="mb-2 text-sm text-slate-600">
                {{ 'attempt.chooseMany' | transloco }}
              </legend>
              @for (option of question.options ?? []; track option.id) {
                <label class="flex items-start gap-2 text-slate-800">
                  <input
                    type="checkbox"
                    class="mt-1"
                    [checked]="isSelected(question, option.id)"
                    (change)="toggleOption(question, option.id)"
                  />
                  <span>{{ option.text }}</span>
                </label>
              }
            </fieldset>
          }
          @case ('short_answer') {
            <label class="block space-y-1">
              <span class="text-sm text-slate-600">
                {{ 'attempt.textAnswerLabel' | transloco }}
              </span>
              <textarea
                rows="4"
                class="w-full rounded border border-slate-300 px-3 py-2"
                [attr.maxlength]="textAnswerMaxLength"
                [value]="draftFor(question).textAnswer ?? ''"
                (input)="onTextInput(question, $any($event.target).value)"
                (blur)="flushText()"
              ></textarea>
              <span class="text-xs text-slate-500">
                {{ 'attempt.charactersLeft' | transloco: { count: charactersLeft(question) } }}
              </span>
            </label>
          }
          @default {
            <fieldset class="space-y-2">
              <legend class="mb-2 text-sm text-slate-600">
                {{ 'attempt.chooseOne' | transloco }}
              </legend>
              @for (option of question.options ?? []; track option.id) {
                <label class="flex items-start gap-2 text-slate-800">
                  <input
                    type="radio"
                    class="mt-1"
                    [name]="question.attemptQuestionId"
                    [checked]="isSelected(question, option.id)"
                    (change)="selectOnlyOption(question, option.id)"
                  />
                  <span>{{ option.text }}</span>
                </label>
              }
            </fieldset>
          }
        }
      </article>

      <p class="mb-4 text-sm" data-testid="save-state">
        <span [class.text-red-700]="saveState() === 'failed'" [class.text-slate-600]="true">
          {{ 'attempt.saveState.' + saveState() | transloco }}
        </span>
        @if ((saveState() === 'failed' || saveState() === 'retrying') && !sessionExpired()) {
          <button
            type="button"
            class="ml-2 font-medium text-slate-900 underline"
            (click)="retrySaves()"
          >
            {{ 'attempt.retrySave' | transloco }}
          </button>
        }
      </p>

      @if (unsavedBlocked()) {
        <p
          class="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"
          role="alert"
          data-testid="unsaved-blocked"
        >
          {{ 'attempt.unsavedBlocked' | transloco }}
        </p>
      }

      @if (submitErrorCode(); as code) {
        <p
          class="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
          role="alert"
          data-testid="submit-error"
        >
          {{ 'errors.' + code | transloco }}
        </p>
      }

      <div class="flex flex-wrap items-center gap-3">
        <button
          type="button"
          class="rounded border border-slate-300 px-4 py-2 text-sm font-medium disabled:opacity-50"
          [disabled]="currentIndex() === 0"
          (click)="previous()"
        >
          {{ 'attempt.previous' | transloco }}
        </button>
        <button
          type="button"
          class="rounded border border-slate-300 px-4 py-2 text-sm font-medium disabled:opacity-50"
          [disabled]="currentIndex() >= questions().length - 1"
          (click)="next()"
        >
          {{ 'attempt.next' | transloco }}
        </button>
        <button
          type="button"
          class="ml-auto rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          [disabled]="submitting() || sessionExpired()"
          (click)="submit()"
          data-testid="submit"
        >
          {{ (submitting() ? 'attempt.submitting' : 'attempt.submit') | transloco }}
        </button>
      </div>
    } @else {
      <p class="text-slate-600">{{ 'attempt.emptyPaper' | transloco }}</p>
    }
  `,
})
export class TakeAttemptComponent {
  private readonly api = inject(AttemptsApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly platformId = inject(PLATFORM_ID);

  readonly textAnswerMaxLength = TEXT_ANSWER_MAX_LENGTH;

  readonly loading = signal(true);
  readonly errorCode = signal<string | null>(null);
  readonly submitErrorCode = signal<string | null>(null);
  readonly attemptClosedCode = signal<string | null>(null);
  readonly unsavedBlocked = signal(false);
  readonly submitting = signal(false);
  /**
   * True forever once any write — autosave or submit — has hit `401 UNAUTHENTICATED`.
   * Component-owned and monotonic on purpose: the queue's own `failureCode` is one
   * mutable signal for the whole queue, and `retryNow()` (which `submit()` calls on
   * every attempt) unconditionally resets it — so mirroring it directly would let a
   * submit right after an autosave 401 flip the retry button back on and race the
   * redirect. This flag never resets, so once expired it stays expired.
   */
  readonly sessionExpired = signal(false);

  readonly attemptId = signal('');
  readonly attempt = signal<AttemptResumeResponse | null>(null);
  readonly answers = signal<Readonly<Record<string, AnswerDraft>>>({});
  readonly currentIndex = signal(0);

  /** Device-clock offset measured once, from the same response that carried the deadline. */
  private readonly skewMs = signal(0);
  private readonly nowMs = signal(Date.now());

  /**
   * `Idempotency-Key` for this screen's submit, minted once so a retry after a network
   * failure replays the same key rather than presenting itself as a new submit.
   */
  private submitKey = '';

  private readonly queue = new AnswerSaveQueue({
    save: async (attemptQuestionId, draft) => {
      await firstValueFrom(this.api.saveAnswer(this.attemptId(), attemptQuestionId, draft));
    },
    onFailure: (code) => {
      if (code === 'UNAUTHENTICATED') {
        // The session died mid-attempt. Nothing more can be saved with this cookie, but
        // everything up to the last success is already on the server — sign back in and
        // resume picks that copy up again, so there is no loss to warn about here.
        this.sessionExpired.set(true);
        redirectToSignIn(this.router);
        return;
      }
      if (ATTEMPT_CLOSED_CODES.includes(code)) {
        this.attemptClosedCode.set(code);
      }
    },
  });

  private pendingTextQuestionId: string | null = null;
  private readonly textAutosave = createDebouncedAutosave(TEXT_AUTOSAVE_DELAY_MS, async () => {
    const questionId = this.pendingTextQuestionId;
    this.pendingTextQuestionId = null;
    if (questionId !== null) {
      this.queue.enqueue(questionId, this.answers()[questionId] ?? EMPTY_DRAFT);
    }
  });

  readonly questions = computed<readonly AttemptQuestion[]>(() => this.attempt()?.questions ?? []);
  readonly currentQuestion = computed<AttemptQuestion | null>(
    () => this.questions()[this.currentIndex()] ?? null,
  );

  readonly remainingMs = computed(() =>
    attemptRemainingMs(this.attempt()?.deadlineAt ?? null, this.nowMs(), this.skewMs()),
  );
  readonly remainingLabel = computed(() => {
    const remaining = this.remainingMs();
    return remaining === null ? null : formatRemaining(remaining);
  });
  /** Display only — nothing branches on this except the banner. */
  readonly timeUp = computed(() => this.remainingMs() === 0);

  readonly saveState = computed(() => this.queue.overallState());

  constructor() {
    this.route.paramMap
      .pipe(
        map((params) => params.get('attemptId') ?? ''),
        distinctUntilChanged(),
        switchMap((attemptId) => {
          this.attemptId.set(attemptId);
          this.loading.set(true);
          this.errorCode.set(null);
          return recoverLoadError(this.api.resume(attemptId), (code) => {
            this.attempt.set(null);
            if (code === 'UNAUTHENTICATED') {
              redirectToSignIn(this.router);
              return;
            }
            this.errorCode.set(code);
          });
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((response) => {
        if (response) {
          this.applyResume(response);
        }
        this.loading.set(false);
      });

    if (isPlatformBrowser(this.platformId)) {
      const ticker = setInterval(() => this.nowMs.set(Date.now()), COUNTDOWN_TICK_MS);
      const onOnline = (): void => this.queue.retryNow();
      globalThis.addEventListener('online', onOnline);
      this.destroyRef.onDestroy(() => {
        clearInterval(ticker);
        globalThis.removeEventListener('online', onOnline);
      });
    }
  }

  /** Rebuilds the whole screen from the server's copy — the resume path (Done-when bar). */
  private applyResume(response: AttemptResumeResponse): void {
    const drafts: Record<string, AnswerDraft> = {};
    for (const answer of response.answers) {
      drafts[answer.attemptQuestionId] = {
        selectedOptionIds: [...answer.selectedOptionIds],
        textAnswer: answer.textAnswer,
      };
    }
    this.attempt.set(response);
    this.answers.set(drafts);
    this.currentIndex.set(0);
    this.skewMs.set(attemptClockSkewMs(response.serverTime, Date.now()));
    this.nowMs.set(Date.now());
    this.submitKey = crypto.randomUUID();
    this.errorCode.set(null);
  }

  draftFor(question: AttemptQuestion): AnswerDraft {
    return this.answers()[question.attemptQuestionId] ?? EMPTY_DRAFT;
  }

  isSelected(question: AttemptQuestion, optionId: string): boolean {
    return this.draftFor(question).selectedOptionIds.includes(optionId);
  }

  isAnswered(question: AttemptQuestion): boolean {
    const draft = this.draftFor(question);
    return draft.selectedOptionIds.length > 0 || (draft.textAnswer ?? '').trim().length > 0;
  }

  charactersLeft(question: AttemptQuestion): number {
    return TEXT_ANSWER_MAX_LENGTH - (this.draftFor(question).textAnswer ?? '').length;
  }

  /** `single_choice` and `true_false`: at most one id may be sent. */
  selectOnlyOption(question: AttemptQuestion, optionId: string): void {
    this.setDraft(question, { selectedOptionIds: [optionId], textAnswer: null });
  }

  toggleOption(question: AttemptQuestion, optionId: string): void {
    const selected = this.draftFor(question).selectedOptionIds;
    const next = selected.includes(optionId)
      ? selected.filter((id) => id !== optionId)
      : [...selected, optionId];
    this.setDraft(question, { selectedOptionIds: next, textAnswer: null });
  }

  onTextInput(question: AttemptQuestion, value: string): void {
    // `short_answer` freezes no options, so `selectedOptionIds` must stay empty. The clamp
    // mirrors the server's `TEXT_ANSWER_MAX_LENGTH` so an over-long body never becomes a
    // guaranteed `400` that would block submit.
    const draft: AnswerDraft = {
      selectedOptionIds: [],
      textAnswer: value.slice(0, TEXT_ANSWER_MAX_LENGTH),
    };
    this.answers.update((current) => ({ ...current, [question.attemptQuestionId]: draft }));
    this.pendingTextQuestionId = question.attemptQuestionId;
    this.textAutosave.schedule();
  }

  flushText(): void {
    void this.textAutosave.flush();
  }

  goTo(index: number): void {
    if (index < 0 || index >= this.questions().length) {
      return;
    }
    this.flushText();
    this.currentIndex.set(index);
  }

  previous(): void {
    this.goTo(this.currentIndex() - 1);
  }

  next(): void {
    this.goTo(this.currentIndex() + 1);
  }

  retrySaves(): void {
    this.queue.retryNow();
  }

  async submit(): Promise<void> {
    if (this.submitting() || this.sessionExpired()) {
      // Already expired (an autosave 401 got here first): `queue.retryNow()` below would
      // reset the queue's failure code and flash the retry button back on, racing the
      // redirect already in flight. Nothing left to do here but wait for it to land.
      return;
    }
    this.submitting.set(true);
    this.unsavedBlocked.set(false);
    this.submitErrorCode.set(null);
    try {
      // Anything typed but not yet queued goes out first, then the queue gets one more
      // pass, so submit never grades a paper the server has not fully received.
      await this.textAutosave.flush();
      this.queue.retryNow();
      await this.queue.settle();
      if (this.queue.hasUnsaved()) {
        this.unsavedBlocked.set(true);
        return;
      }
      // The graded body is deliberately not kept: the review screen re-reads
      // `GET /attempts/{id}/review`, so no answer key ever lands in this screen's state.
      await firstValueFrom(this.api.submit(this.attemptId(), this.submitKey));
      await this.router.navigate(['/attempts', this.attemptId(), 'review'], { replaceUrl: true });
    } catch (error) {
      const code = knowhubApiErrorCode(error);
      if (code === 'UNAUTHENTICATED') {
        this.sessionExpired.set(true);
        redirectToSignIn(this.router);
      } else if (ATTEMPT_CLOSED_CODES.includes(code)) {
        this.attemptClosedCode.set(code);
      } else {
        this.submitErrorCode.set(code);
      }
    } finally {
      this.submitting.set(false);
    }
  }

  private setDraft(question: AttemptQuestion, draft: AnswerDraft): void {
    this.answers.update((current) => ({ ...current, [question.attemptQuestionId]: draft }));
    this.queue.enqueue(question.attemptQuestionId, draft);
  }
}
