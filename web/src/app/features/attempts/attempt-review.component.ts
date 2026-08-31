import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import type { AttemptReviewItem, AttemptReviewResponse } from '@knowhub/contracts';
import { distinctUntilChanged, map, switchMap } from 'rxjs';

import { AttemptsApiService } from '../../api/attempts-api.service';
import { recoverLoadError } from '../content/load-stream';
import { redirectToSignIn } from './redirect-to-sign-in';

/** How a single reviewed question reads to the student who wrote it. */
type ReviewOutcome = 'correct' | 'incorrect' | 'unanswered';

/**
 * The two statuses the review endpoint can return on its success path (`docs/05-API.md`
 * § Assessment — taking a test, review precedence table). `in_progress` and `abandoned`
 * are `409 ATTEMPT_NOT_GRADED` and never reach this screen, so no label exists for them.
 */
const STATUS_LABELS: Readonly<Record<string, string>> = {
  submitted: 'attemptReview.status.submitted',
  expired: 'attemptReview.status.expired',
};

/**
 * `/attempts/:attemptId/review` — the per-question review of a graded attempt.
 *
 * It exists because submit is not a reachable source of review data for every student: a
 * student who runs out of time has their attempt swept to `expired`, and a submit on an
 * `expired` attempt is `410` permanently. Their attempt still carries a real score, so
 * `expired` is rendered here as a real result and never as a failure state.
 *
 * `correctAnswer` and `explanation` are OPTIONAL on every entry. Whether they appear is
 * the server's decision — the reveal gate (`docs/05-API.md` § The reveal gate), which
 * depends on `tests.reveal_answers` and on server time. This screen renders what arrived
 * and neither re-implements nor infers that gate. `isCorrect`, `pointsAwarded`,
 * `scorePercent` and `passed` are the student's own result, always present, and are shown
 * even when the answer key is withheld.
 *
 * The response deliberately carries no `pointsEarned`, `certificateCode` or `newBadges`:
 * those describe a one-time award at grading time and are read from `/me/points`,
 * `/me/certificates` and `/me/badges`. Nothing here is carried over from a submit response
 * either, so re-opening this URL can never look like a second award.
 */
@Component({
  selector: 'app-attempt-review',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe],
  template: `
    @if (loading()) {
      <p class="text-slate-600">{{ 'attemptReview.loading' | transloco }}</p>
    } @else if (errorCode(); as code) {
      <section class="mx-auto max-w-xl space-y-4" data-testid="review-error">
        <h1 class="text-2xl font-semibold text-slate-900">
          {{ 'attemptReview.errorTitle' | transloco }}
        </h1>
        <p
          class="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"
          role="alert"
          data-testid="review-error-message"
        >
          {{ 'errors.' + code | transloco }}
        </p>
        <a
          routerLink="/"
          class="inline-block rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white"
        >
          {{ 'common.backHome' | transloco }}
        </a>
      </section>
    } @else if (result(); as review) {
      <section class="mx-auto max-w-3xl space-y-8">
        <header class="space-y-3" data-testid="review-summary">
          <div class="flex flex-wrap items-baseline gap-3">
            <h1 class="text-2xl font-semibold text-slate-900">
              {{ 'attemptReview.title' | transloco }}
            </h1>
            @if (statusLabelKey(); as statusKey) {
              <span
                class="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium uppercase tracking-wide text-slate-600"
                data-testid="review-status"
              >
                {{ statusKey | transloco }}
              </span>
            }
          </div>

          <p class="text-3xl font-semibold text-slate-900" data-testid="review-score">
            {{ 'attemptReview.scoreValue' | transloco: { score: scoreDisplay() } }}
          </p>

          <dl class="flex flex-wrap gap-x-8 gap-y-2 text-sm text-slate-600">
            <div>
              <dt class="font-medium text-slate-800">
                {{ 'attemptReview.pointsLabel' | transloco }}
              </dt>
              <dd data-testid="review-points">
                {{
                  'attemptReview.pointsValue'
                    | transloco: { awarded: review.pointsAwarded, possible: review.pointsPossible }
                }}
              </dd>
            </div>
            <div>
              <dt class="font-medium text-slate-800">
                {{ 'attemptReview.scoreLabel' | transloco }}
              </dt>
              <dd
                class="font-semibold"
                [class.text-emerald-700]="review.passed"
                [class.text-slate-900]="!review.passed"
                data-testid="review-passed"
              >
                {{ (review.passed ? 'attemptReview.passed' : 'attemptReview.failed') | transloco }}
              </dd>
            </div>
          </dl>

          @if (review.status === 'expired') {
            <p
              class="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700"
              data-testid="review-expired-note"
            >
              {{ 'attemptReview.expiredNote' | transloco }}
            </p>
          }
        </header>

        @if (answersWithheld()) {
          <p
            class="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700"
            data-testid="answers-withheld"
          >
            {{ 'attemptReview.answersHidden' | transloco }}
          </p>
        }

        @if (items().length === 0) {
          <p class="text-slate-600" data-testid="review-empty">
            {{ 'attemptReview.empty' | transloco }}
          </p>
        } @else {
          <section class="space-y-4">
            <h2 class="text-lg font-semibold text-slate-900">
              {{ 'attemptReview.questionsTitle' | transloco }}
            </h2>
            <ol class="space-y-4">
              @for (item of items(); track item.attemptQuestionId; let i = $index) {
                <li
                  class="rounded-lg border border-slate-200 p-4 space-y-3"
                  [attr.data-outcome]="outcomeOf(item)"
                  data-testid="review-item"
                >
                  <div class="flex flex-wrap items-baseline justify-between gap-2">
                    <p class="text-xs font-medium uppercase tracking-wide text-slate-500">
                      {{ 'attemptReview.questionNumber' | transloco: { number: i + 1 } }}
                    </p>
                    <p
                      class="text-sm font-semibold"
                      [class.text-emerald-700]="outcomeOf(item) === 'correct'"
                      [class.text-red-700]="outcomeOf(item) === 'incorrect'"
                      [class.text-slate-500]="outcomeOf(item) === 'unanswered'"
                      data-testid="review-outcome"
                    >
                      {{ 'attemptReview.outcome.' + outcomeOf(item) | transloco }}
                    </p>
                  </div>

                  <p class="font-medium text-slate-900">{{ item.prompt }}</p>
                  <p class="text-xs text-slate-500" data-testid="review-item-points">
                    {{ 'attemptReview.questionPoints' | transloco: { points: item.pointsAwarded } }}
                  </p>

                  <div class="space-y-1">
                    <p class="text-sm font-medium text-slate-800">
                      {{ 'attemptReview.yourAnswer' | transloco }}
                    </p>
                    @if (item.yourAnswer.length === 0) {
                      <p class="text-sm italic text-slate-500" data-testid="your-answer">
                        {{ 'attemptReview.notAnswered' | transloco }}
                      </p>
                    } @else {
                      <ul class="list-disc pl-5 text-sm text-slate-700" data-testid="your-answer">
                        @for (answer of item.yourAnswer; track $index) {
                          <li>{{ answer }}</li>
                        }
                      </ul>
                    }
                  </div>

                  @if (item.correctAnswer; as correctAnswer) {
                    <div class="space-y-1">
                      <p class="text-sm font-medium text-slate-800">
                        {{ 'attemptReview.correctAnswer' | transloco }}
                      </p>
                      <ul
                        class="list-disc pl-5 text-sm text-emerald-800"
                        data-testid="correct-answer"
                      >
                        @for (answer of correctAnswer; track $index) {
                          <li>{{ answer }}</li>
                        }
                      </ul>
                    </div>
                  }

                  @if (item.explanation; as explanation) {
                    <div class="space-y-1">
                      <p class="text-sm font-medium text-slate-800">
                        {{ 'attemptReview.explanation' | transloco }}
                      </p>
                      <p
                        class="whitespace-pre-wrap text-sm text-slate-700"
                        data-testid="explanation"
                      >
                        {{ explanation }}
                      </p>
                    </div>
                  }
                </li>
              }
            </ol>
          </section>
        }

        <a routerLink="/" class="inline-block text-sm font-medium text-slate-700 hover:underline">
          {{ 'common.backHome' | transloco }}
        </a>
      </section>
    }
  `,
})
export class AttemptReviewComponent {
  private readonly api = inject(AttemptsApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  readonly loading = signal(true);
  readonly errorCode = signal<string | null>(null);
  readonly result = signal<AttemptReviewResponse | null>(null);

  readonly items = computed<readonly AttemptReviewItem[]>(() => this.result()?.review ?? []);

  /**
   * The score exactly as the server sent it, never re-rounded here.
   *
   * `attempts.score_percent` is `numeric(5, 2)`, and the server decided `passed` by
   * comparing that same two-decimal value against `tests.pass_score_percent` — which has
   * no integer constraint, so a pass mark of `70.6` is legal. Rounding `70.59` to `70.6`
   * for display would print the threshold itself directly beside "Not passed", making the
   * screen look like it disagrees with the server. `passed` is authoritative; the number
   * next to it must not read as meeting a bar the server says was missed.
   */
  readonly scoreDisplay = computed(() => this.result()?.scorePercent ?? 0);

  readonly statusLabelKey = computed(() => STATUS_LABELS[this.result()?.status ?? ''] ?? null);

  /**
   * True when the response carried no correct answer at ALL — the observable shape of a
   * withheld answer key. This describes what arrived; it does not compute the reveal gate,
   * which needs `tests.reveal_answers` and `available_to` and lives on the server.
   *
   * `every`, not `some`: the banner tells the student that correct answers are not shown,
   * so a single revealed answer must suppress it. `some` would show the banner on a review
   * that is mostly — or entirely — revealed.
   */
  readonly answersWithheld = computed(() => {
    const items = this.items();
    return items.length > 0 && items.every((item) => item.correctAnswer === undefined);
  });

  constructor() {
    this.route.paramMap
      .pipe(
        map((params) => params.get('attemptId') ?? ''),
        distinctUntilChanged(),
        switchMap((attemptId) => {
          this.loading.set(true);
          this.errorCode.set(null);
          return recoverLoadError(this.api.review(attemptId), (code) => {
            this.result.set(null);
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
          this.result.set(response);
        }
        this.loading.set(false);
      });
  }

  /**
   * An unanswered question is not a wrong answer. Both carry `isCorrect: false` and
   * `pointsAwarded: 0`, but only one of them is something the student got wrong, and the
   * distinction matters to someone reading their own paper. Unanswered questions arrive
   * with an empty `yourAnswer` because grading writes no `attempt_answers` row for them
   * (`docs/05-API.md` § Assessment — taking a test).
   */
  outcomeOf(item: AttemptReviewItem): ReviewOutcome {
    if (item.yourAnswer.length === 0) {
      return 'unanswered';
    }
    return item.isCorrect ? 'correct' : 'incorrect';
  }
}
