import { Injectable, Logger } from '@nestjs/common';

import {
  ErrorCode,
  type AttemptNewBadge,
  type AttemptReviewItem,
  type AttemptSubmitResponse,
  type LocaleCode,
} from '@knowhub/contracts';

import { throwAttemptsDomainError } from './attempts-domain.error';
import {
  AttemptsGradingRepository,
  type AttemptReviewCorrectAnswer,
} from './attempts-grading.repository';
import { AttemptsGradingService } from './attempts-grading.service';
import { AttemptsPostGradingService } from './attempts-post-grading.service';
import {
  AttemptsReviewReadRepository,
  type GradedAttemptRow,
  type ReviewAnswerRow,
  type ReviewPaperRow,
  type RevealSettingsRow,
} from './attempts-review-read.repository';

/**
 * T7-A — `POST /attempts/{attemptId}/submit`'s service half: the submit-precedence table
 * (docs/05-API.md § Assessment — taking a test), the response body, and the reveal gate
 * over `review[]`.
 *
 * NOT built here (owner slicing, 2026-08-23): the controller, the required
 * `Idempotency-Key` header, auth and the `10 / min per user` rate limit — T7-B. This
 * service returns which of the two documented outcomes applies and the controller maps it
 * to `200` or `410`; it does not know about HTTP.
 *
 * **There is no idempotency store** (owner ruling, 2026-08-23 — the decision docs/05-API.md
 * explicitly left "to the submit task"). Every replay guarantee the docs make is already
 * structural, so a store would add a second source of truth for the same fact:
 * - Grading twice is impossible: `gradeAttempt` locks the attempt and returns
 *   `already_finalised` for anything not `in_progress` (rows 2 and 3 below).
 * - Awarding twice is impossible: `point_events.idempotent_award` is `UNIQUE NULLS NOT
 *   DISTINCT (user_id, source_type, source_id)` and the insert is `ON CONFLICT DO NOTHING`
 *   (docs/04-DATA-MODEL.md § 7, "The replay guarantee rests entirely on ...").
 * - The `200` body is rebuilt from the attempt itself, so a replay reproduces it because
 *   the underlying rows have not changed — not because a copy was cached.
 * Row 4's `410` therefore persists no idempotency record either: it has nothing to persist
 * that the attempt row does not already say.
 *
 * **T7 — badges, certificates and the enqueue chain.** `AttemptsPostGradingService`
 * (`attempts-post-grading.service.ts`) owns everything that happens AFTER the grading
 * transaction commits — badge evaluation, certificate issuance, `scoring.rebuild` — and
 * this file only decides WHEN to call it, never what it does. `runAfterFreshPass` runs
 * exactly once per genuinely fresh pass — `gradeAttempt`'s `outcome === 'graded'`, never a
 * replay's `already_finalised` — because badge evaluation is not safe to re-run (see that
 * class's own header). `certificateStep` (the guarded wrapper around `resolveCertificateCode`)
 * alone is safe on EVERY graded-and-passed response, including a replay, because
 * `issueForAttempt` is idempotent (`docs/05-API.md`'s replay ruling, dated 2026-08-29) and
 * `certificateStep` degrades a transient eligibility-read failure to `certificateCode:
 * undefined` instead of throwing, so a replay's `200` is never turned into a `500`.
 *
 * **Row 4 (a fresh grade into `expired` that still passes) owes the chain too** (owner
 * ruling, 2026-08-29, fixing a CRITICAL a reviewer caught: the early `410` return used to
 * skip it entirely, and the sweep can never revisit an attempt it does not select —
 * `docs/04-DATA-MODEL.md` § 7, "the sweep must never be able to change the outcome").
 * `graded.outcome === 'graded' && graded.passed` is true on row 4 exactly as it is on row
 * 5 — `gradeAttempt` does not vary that shape by which status it stamped — so
 * `runPostGradingForExpiredPass` below runs the SAME `runAfterFreshPass` chain as a SIDE
 * EFFECT ONLY, mirroring `AttemptsSweepService#runPostGrading`. The `410` response itself
 * is unchanged: no result body ships on this path, first call or replay alike (a replay of
 * an expired attempt is row 3, `already_finalised`, which never reaches `outcome ===
 * 'graded'` and therefore never re-runs the chain — it already ran, on row 4 or the sweep).
 */

/** What the controller turns into HTTP. `410` carries no score by documented design. */
export type SubmitOutcome =
  { outcome: 'graded'; body: AttemptSubmitResponse } | { outcome: 'deadline_passed' };

@Injectable()
export class AttemptsSubmitService {
  private readonly logger = new Logger(AttemptsSubmitService.name);

  constructor(
    private readonly gradingService: AttemptsGradingService,
    private readonly reviewRepository: AttemptsReviewReadRepository,
    private readonly gradingRepository: AttemptsGradingRepository,
    private readonly postGrading: AttemptsPostGradingService,
  ) {}

  /**
   * The precedence table, in order (docs/05-API.md). Rows 1-5 are not five branches here
   * because `gradeAttempt` already resolves most of them under its own row lock — which is
   * the point, since deciding them out here would mean deciding them on state read before
   * the lock:
   *
   * | row | attempt state                      | resolved by                                   |
   * | --- | ---------------------------------- | --------------------------------------------- |
   * | 1   | not the caller's attempt           | `gradeAttempt`'s ownership check -> `NOT_FOUND` |
   * | 2   | `submitted`                        | `already_finalised` -> the ORIGINAL body, `200` |
   * | 3   | `expired` / `abandoned`            | `already_finalised` -> `410`                    |
   * | 4   | `in_progress`, past deadline+grace | graded into `expired` -> `410` (award chain runs as a side effect if it passed) |
   * | 5   | `in_progress`, on time             | graded into `submitted` -> `200`                |
   *
   * Rows 4 and 5 are decided INSIDE the grading transaction, from a clock read after the
   * lock resolves (`GradeAttemptParams.trigger`) — never here, where a decision could be
   * stale by the time the write lands (AGENTS.md hard rule 4).
   *
   * Rows 2 and 3 both mean "already graded, do not re-grade": the difference is only that a
   * `submitted` attempt has a result to return and an `expired`/`abandoned` one, by
   * documented design, does not. Row 4 is NOT the same as row 3 despite both returning
   * `410`: row 4 is a fresh grading write (`gradeAttempt`'s `outcome === 'graded'`) and, on
   * a pass, still owes badges/certificate/enqueues as side effects — only the RESPONSE body
   * is withheld, same as always. Row 3 is a replay of an attempt already graded by an
   * earlier row 4 or by the sweep, so it never re-runs the chain.
   */
  async submit(userId: string, attemptId: string): Promise<SubmitOutcome> {
    const graded = await this.gradingService.gradeAttempt({
      attemptId,
      owner: { userId },
      trigger: 'submit',
    });

    // Rows 3 and 4 — `expired` or `abandoned`, whether this call expired it or found it so.
    // No score in the body either way (docs/05-API.md).
    if (graded.status !== 'submitted') {
      // Row 4 only: a FRESH grading write (never row 3's replay, which is always
      // `already_finalised` and therefore never `outcome === 'graded'`) that passed still
      // owes the full award chain — badges, the scoring-rebuild enqueue, the debounced
      // leaderboard enqueue, certificate issuance — as a SIDE EFFECT, even though the `410`
      // response carries no result body (docs/04-DATA-MODEL.md § 7, "an expired attempt
      // that still passes awards the same reward ... the sweep must never be able to
      // change the outcome"; the sweep only selects `in_progress` attempts, so this is the
      // only chance this pass ever gets).
      if (graded.outcome === 'graded' && graded.passed) {
        await this.runPostGradingForExpiredPass(userId, attemptId);
      }
      return { outcome: 'deadline_passed' };
    }

    // `outcome === 'graded'` means THIS call is the one that just performed the grading
    // write — row 5. `already_finalised` (row 2) means an EARLIER call already did, and
    // this one is a replay. That distinction is exactly what gates
    // `AttemptsPostGradingService.runAfterFreshPass` below: badge evaluation must run once
    // per fresh pass, never again on a replay (that class's own header).
    const isFreshGrade = graded.outcome === 'graded';

    // Rows 2 and 5 both land here, and deliberately build the SAME body the same way: row 5
    // reads back what it just wrote, row 2 reads back what an earlier call wrote. A replay
    // reproduces the original result because the rows it is built from have not changed.
    return { outcome: 'graded', body: await this.buildBody(userId, attemptId, isFreshGrade) };
  }

  /**
   * Row 4's side-effect-only award chain — mirrors `AttemptsSweepService#runPostGrading`
   * exactly, including the guard shape: `AttemptsPostGradingService.runAfterFreshPass`
   * already collects-never-throws internally (its own header), so this wrapper exists only
   * for the one thing that class cannot guard itself — reading back `testId` to call it
   * with. A failure here must not turn the `410` this call is about to return into a `500`;
   * the attempt is already correctly `expired` with a real score, only the award side
   * effects would be missing, and they are re-derivable (a future `scoring.rebuild` full
   * pass, `/me/badges` once evaluated some other way) rather than lost data.
   */
  private async runPostGradingForExpiredPass(userId: string, attemptId: string): Promise<void> {
    try {
      const attempt = await this.reviewRepository.findGradedAttempt(attemptId);
      if (!attempt) {
        // gradeAttempt just resolved this attempt under its own row lock, so it exists.
        throw new Error(
          `runPostGradingForExpiredPass: attempt ${attemptId} vanished after grading`,
        );
      }
      await this.postGrading.runAfterFreshPass({ userId, attemptId, testId: attempt.testId });
    } catch (error) {
      this.logger.error(
        `attempts_submit_post_grading_failed attemptId=${attemptId} error=${errorMessage(error)}`,
      );
    }
  }

  private async buildBody(
    userId: string,
    attemptId: string,
    isFreshGrade: boolean,
  ): Promise<AttemptSubmitResponse> {
    const attempt = await this.reviewRepository.findGradedAttempt(attemptId);
    if (!attempt) {
      // gradeAttempt just resolved this attempt under a row lock, so it exists.
      throwAttemptsDomainError(ErrorCode.NOT_FOUND);
    }

    const reveal = await this.reviewRepository.findRevealSettings(attemptId);
    if (!reveal) {
      throwAttemptsDomainError(ErrorCode.NOT_FOUND);
    }

    // Badges/certificate/enqueues only ever apply to a PASS (docs/04-DATA-MODEL.md § 7:
    // only a pass writes a `point_events` row, and nothing else here changes on a fail
    // either) — a failing attempt gets no certificate, no badges and no enqueue, on a
    // fresh grade or a replay alike.
    let newBadges: AttemptNewBadge[] = [];
    let certificateCode: string | undefined;
    if (attempt.passed === true) {
      if (isFreshGrade) {
        const outcome = await this.postGrading.runAfterFreshPass({
          userId,
          attemptId,
          testId: attempt.testId,
        });
        newBadges = outcome.newBadges;
        certificateCode = outcome.certificateCode;
      } else {
        // Replay (row 2): `newBadges` stays `[]` by design — see
        // `AttemptsPostGradingService`'s header and `docs/05-API.md`'s replay ruling.
        // `certificateCode` still re-derives, because `issueForAttempt` is idempotent. Goes
        // through the SAME guarded `certificateStep` wrapper the fresh-pass path uses (that
        // method's own comment): the eligibility read inside it is not guarded by its own
        // `try`, so calling `resolveCertificateCode` directly here would let a transient
        // throw turn this already-graded `200` into a `500` — the client would then retry a
        // replay that has nothing left to grade. `certificateStep` degrades to `undefined`
        // and logs instead, matching the chain's collect-never-throw posture; the client
        // recovers the durable state via `GET /me/certificates`.
        certificateCode = await this.postGrading.certificateStep(attemptId, attempt.testId);
      }
    }

    return {
      attemptId,
      status: attempt.status,
      // The stored `numeric(5,2)` is a STRING on purpose (the exact decimal, never a
      // float); the contract's `scorePercent` is a number, so the conversion happens here,
      // at the edge, and nowhere earlier.
      scorePercent: Number(attempt.scorePercent ?? '0'),
      pointsAwarded: attempt.pointsAwarded ?? 0,
      pointsPossible: attempt.pointsPossible,
      passed: attempt.passed ?? false,
      // Read back from the ledger, not taken from the grading call: on a replay
      // `gradeAttempt` awards nothing and would report `0`, but row 2 owes the caller the
      // ORIGINAL result.
      pointsEarned: await this.reviewRepository.findAwardedPoints(userId, attemptId),
      certificateCode,
      newBadges,
      review: await this.buildReview(attemptId, attempt, reveal),
    };
  }

  private async buildReview(
    attemptId: string,
    attempt: GradedAttemptRow,
    reveal: RevealSettingsRow,
  ): Promise<AttemptReviewItem[]> {
    const [paper, answers] = await Promise.all([
      this.reviewRepository.findReviewPaper(attemptId),
      this.reviewRepository.findReviewAnswers(attemptId),
    ]);

    const revealing = shouldReveal(reveal, new Date());

    // The two secret reads are issued ONLY when the gate is open. Under `never` — and under
    // `after_test_closes` before the test closes — nothing that could carry a correct
    // answer is fetched at all, so the gate is enforced by not asking, not by filtering a
    // result that was already in memory.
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

    return buildReviewItems({
      paper,
      answers,
      correctAnswers: keys,
      explanationByQuestion: explanationsForLocale(explanations, attempt.locale),
      revealing,
    });
  }
}

/**
 * The per-question `review[]` items, as a PURE function of what was read — no database, no
 * clock. Exported for its own direct unit test, not because anything else calls it.
 *
 * It exists as a separate function precisely so the reveal gate's SECOND layer can be
 * tested at all. The service's first layer does not issue the secret reads when the gate is
 * shut, which means that through the real service `correctAnswers` is always empty in that
 * case — so a mutation deleting the `revealing &&` checks below changed nothing observable
 * and SURVIVED the whole T7-A suite. The two layers masked each other. Here the two inputs
 * are independent, so "gate shut but the key is in hand" is expressible, and that is the
 * case the test pins: withhold it anyway.
 */
export function buildReviewItems(params: {
  paper: ReviewPaperRow[];
  answers: ReviewAnswerRow[];
  correctAnswers: AttemptReviewCorrectAnswer[];
  explanationByQuestion: Map<string, string | null>;
  revealing: boolean;
}): AttemptReviewItem[] {
  const answersByQuestion = new Map(
    params.answers.map((answer) => [answer.attemptQuestionId, answer]),
  );
  const correctByQuestion = new Map(
    params.correctAnswers.map((key) => [key.attemptQuestionId, key]),
  );

  return params.paper.map((question) => {
    const answer = answersByQuestion.get(question.attemptQuestionId);
    const key = correctByQuestion.get(question.attemptQuestionId);
    const explanation = params.explanationByQuestion.get(question.questionId);

    // A question the student never answered has no `attempt_answers` row at all, and
    // appears with an empty `yourAnswer` and `pointsAwarded: 0` (docs/05-API.md).
    const item: AttemptReviewItem = {
      attemptQuestionId: question.attemptQuestionId,
      prompt: question.prompt,
      yourAnswer: yourAnswerOf(answer),
      isCorrect: answer?.isCorrect ?? false,
      pointsAwarded: answer?.pointsAwarded ?? 0,
    };

    // `correctAnswer` and `explanation` are the ONLY two fields the gate covers — the
    // student's own `isCorrect` and `pointsAwarded` above are returned under all three
    // settings, `never` included (docs/05-API.md § The reveal gate).
    if (params.revealing && key) {
      // Already resolved by the repository — nothing here decides which column a type's
      // correct answer comes from, and nothing here names one.
      item.correctAnswer = key.correctAnswer;
    }
    if (params.revealing && explanation !== undefined && explanation !== null) {
      item.explanation = explanation;
    }
    return item;
  });
}

/**
 * docs/05-API.md § The reveal gate, all three values honoured (owner ruling, 2026-08-11).
 * `now` is the SERVER clock, never a client-supplied time (AGENTS.md hard rule 4).
 *
 * `after_test_closes` with `available_to IS NULL` NEVER reveals. `available_to` is
 * nullable, so a test can be set to reveal "after it closes" and then given no closing
 * date; the doc rules that such a test never reveals, because the alternative — reading a
 * missing end date as "already closed" — hands a teacher who chose `after_test_closes` the
 * exact opposite of their setting, and leaks the answer key early and silently.
 *
 * Exhaustive over the enum: a fourth reveal mode added later is a compile error here rather
 * than falling through to a default that might reveal.
 */
export function shouldReveal(reveal: RevealSettingsRow, now: Date): boolean {
  switch (reveal.revealAnswers) {
    case 'after_submit':
      return true;
    case 'after_test_closes':
      return reveal.availableTo !== null && now > reveal.availableTo;
    case 'never':
      return false;
    default:
      reveal.revealAnswers satisfies never;
      throw new Error(`shouldReveal: unhandled reveal_answers ${String(reveal.revealAnswers)}`);
  }
}

/** The student's own submission, whichever shape the question took. A short-answer text is
 * returned as a one-element array so `yourAnswer` has one type for every question type. */
function yourAnswerOf(
  answer: { selectedOptionIds: string[]; textAnswer: string | null } | undefined,
): string[] {
  if (!answer) {
    return [];
  }
  if (answer.textAnswer !== null) {
    return [answer.textAnswer];
  }
  return answer.selectedOptionIds;
}

/**
 * `findExplanationsForQuestionIds` returns every locale's row; the review shows the
 * attempt's OWN frozen locale and does not fall back to another language — an explanation
 * in a language the student did not choose is worse than none, and unlike `prompt` there is
 * no frozen copy to fall back to.
 *
 * Exported for `attempts-review.service.ts` (T9), which owes the same locale rule:
 * docs/05-API.md gives `GET /attempts/{id}/review` "the same per-entry shape as submit's
 * `review` array", so a second copy here would be a second place for that rule to drift.
 */
export function explanationsForLocale(
  rows: { questionId: string; locale: LocaleCode; explanation: string | null }[],
  locale: LocaleCode,
): Map<string, string | null> {
  return new Map(
    rows.filter((row) => row.locale === locale).map((row) => [row.questionId, row.explanation]),
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
