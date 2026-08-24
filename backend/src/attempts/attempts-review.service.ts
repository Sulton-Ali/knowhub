import { Injectable } from '@nestjs/common';

import { ErrorCode, type AttemptReviewItem, type AttemptReviewResponse } from '@knowhub/contracts';

import { throwAttemptsDomainError } from './attempts-domain.error';
import { AttemptsGradingRepository } from './attempts-grading.repository';
import {
  AttemptsReviewReadRepository,
  type GradedAttemptRow,
  type RevealSettingsRow,
} from './attempts-review-read.repository';
import { buildReviewItems, explanationsForLocale, shouldReveal } from './attempts-submit.service';

/**
 * T9 — `GET /attempts/{attemptId}/review` (docs/05-API.md § Assessment — taking a test).
 *
 * It exists because `POST .../submit` used to be the only source of review data, and a
 * student who runs out of time can never reach it: the sweep grades their attempt into
 * `expired`, and a submit on an `expired` attempt is `410`, permanently. Their attempt
 * carries a real score, and before this endpoint there was no way to see what they got
 * wrong (owner ruling, 2026-08-11).
 *
 * Nothing here re-decides the review shape or the reveal gate. `buildReviewItems`,
 * `shouldReveal` and `explanationsForLocale` are imported from `attempts-submit.service.ts`
 * unchanged, because docs/05-API.md § The reveal gate is normative for BOTH endpoints and a
 * second copy of that three-way logic is a second thing to keep in sync. What this service
 * owns that submit's does not is its own precedence table — see `review` below.
 *
 * **The response carries NOTHING from submit's body beyond the per-entry review shape and
 * the score.** No `pointsEarned`, no `certificateCode`, no `newBadges`: those describe what
 * submit AWARDED at grading time, a one-time event, and repeating them on a re-readable
 * endpoint invites a client to read a second GET as a second award. `attemptReviewResponseSchema`
 * has no field for any of them, so this is a compile-time property, not a review note.
 */

/** What the controller turns into HTTP — one variant per row of the precedence table. */
export type ReviewOutcome =
  | { outcome: 'review'; body: AttemptReviewResponse }
  | { outcome: 'not_found' }
  | { outcome: 'not_graded' };

/**
 * A `GradedAttemptRow` that has PASSED the precedence table: the caller owns it and its
 * status is terminal-with-a-result. Only `review()` below can produce one, by narrowing —
 * so `buildGradedBody`, the only method that reaches an answer key, cannot be called on an
 * `in_progress` attempt without a compile error.
 *
 * That is the point. AGENTS.md hard rule 3 forbids the three protected columns this
 * endpoint reads — the frozen correctness flag on `attempt_question_options`, the readable
 * key on `attempt_question_answer_keys`, and the explanation on `question_translations` —
 * in anything serving an in-progress attempt. (They are not spelled out by name here on
 * purpose: `scripts/guards.sh` greps this module for those tokens and cannot tell prose
 * from a read, so the tripwire stays live over this file rather than being exempted for a
 * comment.) docs/05-API.md permits the reads here ONLY because the status check comes
 * BEFORE them, "not alongside it". A run-time `if` placed
 * earlier in the same method would satisfy the letter of that and be one careless edit away
 * from not satisfying it; a type the check is the sole constructor of survives the edit.
 */
export type ReviewableAttempt = GradedAttemptRow & { status: 'submitted' | 'expired' };

/**
 * The ONLY constructor of `ReviewableAttempt` — `buildGradedBody` cannot be reached without
 * a value this predicate produced, and this predicate is the status check itself.
 *
 * Written POSITIVELY, as "one of the two statuses that carry a result", rather than as "not
 * `in_progress` and not `abandoned`". The two forms agree today and disagree the moment a
 * fifth `attempt_status` is added: the negative form would serve the new status a full
 * review including the answer key, the positive one refuses it a review until somebody
 * decides otherwise. Same fail-closed reasoning as `shouldReveal`'s exhaustive switch.
 */
export function isReviewable(attempt: GradedAttemptRow): attempt is ReviewableAttempt {
  return attempt.status === 'submitted' || attempt.status === 'expired';
}

@Injectable()
export class AttemptsReviewService {
  constructor(
    private readonly reviewRepository: AttemptsReviewReadRepository,
    private readonly gradingRepository: AttemptsGradingRepository,
  ) {}

  /**
   * The precedence table, in order (docs/05-API.md):
   *
   * | row | attempt state            | outcome                                            |
   * | --- | ------------------------ | -------------------------------------------------- |
   * | 1   | not the caller's attempt | `not_found` -> `404 NOT_FOUND`, never `403`        |
   * | 2   | `in_progress`            | `not_graded` -> `409 ATTEMPT_NOT_GRADED`           |
   * | 3   | `abandoned`              | `not_graded` -> `409 ATTEMPT_NOT_GRADED`           |
   * | 4   | `submitted` or `expired` | `review` -> `200`                                  |
   *
   * Row 1 answers `404` for a MISSING attempt and for another student's attempt with the
   * same code and the same body, so the API cannot confirm an attempt id exists to someone
   * who does not own it (owner ruling, 2026-08-09 — docs/05-API.md § Authorization). It is
   * checked FIRST for that reason: a `409` on someone else's `in_progress` attempt would
   * confirm the id just as loudly as a `403`.
   *
   * Row 3 shares row 2's code because it means the same thing to a student: no result.
   * `abandoned` is the sweep's escape hatch for an attempt it could not grade, and
   * `graded_has_score` does not constrain it — its `score_percent` may be `NULL`, so there
   * is genuinely nothing to review (docs/04-DATA-MODEL.md § 7).
   *
   * **This method reads nothing secret.** `findGradedAttempt` returns the owner, the status
   * and the totals — no answer key, no explanation. The secret reads live one call deeper,
   * behind `ReviewableAttempt`, which only the narrowing below produces.
   */
  async review(userId: string, attemptId: string): Promise<ReviewOutcome> {
    const attempt = await this.reviewRepository.findGradedAttempt(attemptId);

    // Row 1 — absent and not-yours are indistinguishable from outside, deliberately.
    if (!attempt || attempt.userId !== userId) {
      return { outcome: 'not_found' };
    }

    // Rows 2 and 3 — `in_progress` and `abandoned` have no result to show. This call is the
    // status check the doc requires BEFORE any answer-key read, and it is also the only
    // thing that can produce the `ReviewableAttempt` the next line needs.
    if (!isReviewable(attempt)) {
      return { outcome: 'not_graded' };
    }

    // Row 4 — and only here does `attempt` satisfy `ReviewableAttempt`.
    return { outcome: 'review', body: await this.buildGradedBody(attemptId, attempt) };
  }

  /**
   * Reachable only with a `ReviewableAttempt` in hand, i.e. only past every row of the
   * precedence table above. This is the half of the endpoint that may touch an answer key.
   */
  private async buildGradedBody(
    attemptId: string,
    attempt: ReviewableAttempt,
  ): Promise<AttemptReviewResponse> {
    const reveal = await this.reviewRepository.findRevealSettings(attemptId);
    if (!reveal) {
      // `test_attempts.test_id` is a `restrict` foreign key, so an attempt we just read
      // always has a test. Unreachable, and loud rather than a silently open gate — a
      // missing reveal setting must never be treated as "reveal".
      throwAttemptsDomainError(ErrorCode.NOT_FOUND);
    }

    return {
      attemptId,
      status: attempt.status,
      // The stored `numeric(5,2)` is a STRING on purpose (the exact decimal, never a
      // float); the contract's `scorePercent` is a number, so the conversion happens here,
      // at the edge. `graded_has_score` guarantees a value for both statuses that reach
      // this method — the fallback is for the type, not for a case that can occur.
      scorePercent: Number(attempt.scorePercent ?? '0'),
      pointsAwarded: attempt.pointsAwarded ?? 0,
      pointsPossible: attempt.pointsPossible,
      passed: attempt.passed ?? false,
      review: await this.buildReview(attemptId, attempt, reveal),
    };
  }

  /**
   * The same two-layer reveal gate submit applies, over the same builder. Layer 1: the
   * secret reads are ISSUED only when the gate is open, so under `never` — and under
   * `after_test_closes` before the test closes — nothing that could carry a correct answer
   * enters the process at all. Layer 2 is inside `buildReviewItems`, which withholds the
   * two gated fields even if it is handed them.
   *
   * `new Date()` is the SERVER clock. Nothing client-supplied reaches `shouldReveal`
   * (AGENTS.md hard rule 4) — `after_test_closes` is decided against `tests.available_to`
   * and this read alone.
   */
  private async buildReview(
    attemptId: string,
    attempt: ReviewableAttempt,
    reveal: RevealSettingsRow,
  ): Promise<AttemptReviewItem[]> {
    const [paper, answers] = await Promise.all([
      this.reviewRepository.findReviewPaper(attemptId),
      this.reviewRepository.findReviewAnswers(attemptId),
    ]);

    const revealing = shouldReveal(reveal, new Date());

    const [keys, explanations] = revealing
      ? await Promise.all([
          this.gradingRepository.findReviewCorrectAnswers(
            paper.map((question) => question.attemptQuestionId),
          ),
          this.gradingRepository.findExplanationsForQuestionIds(
            paper.map((question) => question.questionId),
          ),
        ])
      : [[], []];

    // A question the student never answered has no `attempt_answers` row, so it is absent
    // from `answers` and `buildReviewItems` gives it an empty `yourAnswer` and
    // `pointsAwarded: 0` — the `attempt_questions LEFT JOIN attempt_answers` docs/05-API.md
    // describes, done in memory over two reads rather than in SQL.
    return buildReviewItems({
      paper,
      answers,
      correctAnswers: keys,
      explanationByQuestion: explanationsForLocale(explanations, attempt.locale),
      revealing,
    });
  }
}
