import { Injectable, Logger } from '@nestjs/common';

import type { AttemptNewBadge } from '@knowhub/contracts';

import { BadgesEvaluationService } from '../badges/badges-evaluation.service';
import { CertificatesService } from '../certificates/certificates.service';
import { PathsRepository } from '../paths/paths.repository';
import { LeaderboardQueueService } from '../scoring/leaderboard-queue.service';
import { ScoringRebuildQueueService } from '../scoring/scoring-rebuild-queue.service';
import { AttemptsReviewReadRepository } from './attempts-review-read.repository';

/**
 * T7 — the post-commit half of grading a PASS: badge evaluation, certificate issuance and
 * the enqueue chain (`docs/03-ARCHITECTURE.md` § 1, `docs/05-API.md` § Assessment — taking
 * a test).
 *
 * **Everything here runs strictly AFTER the grading transaction has committed** — never
 * from inside it. `BadgesEvaluationService#evaluateBadgesForUser` and
 * `CertificatesService#issueForAttempt` each open their OWN transaction, on a SECOND pool
 * connection. Calling either one from inside the still-open grading transaction
 * (`AttemptsGradingService#gradeAttempt`) would query state that connection cannot see yet
 * — an ordinary Postgres READ COMMITTED transaction is invisible to every OTHER connection
 * until it commits — which under-awards badges (a rule like `tests_passed >= 1` would not
 * see the attempt that just passed) and needlessly holds a second pool connection open for
 * the duration of a write the first one is still mid-flight on. Neither caller of this
 * class (`AttemptsSubmitService`, `AttemptsSweepService`) passes a `tx` in, and this class
 * has no transaction-scoped variant — that absence is the structural guarantee, not a gap
 * to fill in later.
 *
 * **Failure posture: collect, never throw** (owner instruction, this task). A successfully
 * graded attempt must never become a `500` because a badge query or a certificate insert
 * failed afterward. Every step below is wrapped in its own `try`/`catch`: a failure is
 * logged loudly at `error` level and degrades the corresponding output
 * (`newBadges: []` / `certificateCode: undefined`) rather than propagating.
 * `GET /me/badges` and `GET /me/certificates` are the documented recovery path for a
 * caller that needs the durable state after a degraded response
 * (`docs/05-API.md`'s replay ruling, dated 2026-08-29).
 *
 * **Ordering, fresh-pass path** (this task): badges land BEFORE certificate issuance,
 * which lands BEFORE the scoring-rebuild enqueue, which lands BEFORE the leaderboard
 * enqueue. A badge award writes its own `point_events` row and a certificate issuance
 * writes its own `certificates` row — the rebuild must see both, since it recomputes
 * `user_stats.certificates_count` (as well as points) from committed state. Enqueueing
 * the rebuild before the certificate row commits is exactly the bug T13 fixed: the worker
 * can win the race and undercount `certificates_count` until the next scheduled rebuild.
 * This claim is scoped to a fresh pass going through `runAfterFreshPass` below —
 * reconciliation, manual issuance and revocation each write `certificates`/`certificates_count`
 * on their own paths and still lag until the next scheduled rebuild; bringing those onto
 * the same enqueue-after-write discipline is a separate, unstarted piece of work.
 *
 * Certificate-BEFORE-rebuild is a real data dependency (above). Rebuild-BEFORE-leaderboard
 * is NOT: `LeaderboardMaterialiseRepository#materialise` recomputes straight from
 * `point_events`/`test_attempts`/`tests`, never from `user_stats`, so a leaderboard
 * materialise running before a scoring rebuild would still see every committed point —
 * just through a different query than the rebuild uses. The two enqueues are ordered this
 * way by convention (badges/certificates/points-affecting writes before either
 * derived-state refresh is requested), not because swapping them would produce a wrong
 * leaderboard.
 *
 * **Crash-window trade, this task's reorder:** `certificateStep` below wraps
 * `resolveCertificateCode` — including its eligibility read — for the fresh-pass call site
 * here, so a death between the certificate row committing and the two enqueues below still
 * returns a degraded result instead of losing the enqueues outright (they would otherwise
 * only heal at the 03:00 nightly rebuild — worse than the staleness window this branch
 * fixes). `AttemptsSubmitService`'s row-2 replay call site reuses the same wrapper for the
 * same reason, minus the enqueues it never owed in the first place: a transient throw there
 * must degrade to `certificateCode: undefined` on the already-graded `200`, not a `500`.
 * The equivalent crash window before this task's reorder could instead lose the
 * certificate row itself, which self-heals via `CertificateRenderSweepService`'s
 * reconciliation pass — a candidate at least `CERTIFICATE_RECONCILE_MIN_AGE_MINUTES` (5)
 * old gets picked up on the sweep's own `CERTIFICATE_RENDER_SWEEP_INTERVAL_MS` (15-minute)
 * tick. Durable data (the certificate row) is now the thing protected;
 * cache-like derived state (the enqueue, and therefore the rebuild/leaderboard refresh) is
 * the thing exposed to the slower nightly heal instead — a deliberate trade, not an
 * oversight.
 *
 * **P7-T9b adds `completePathItems`** — the `test`-item half of `learning_path_completions`
 * (`05-API.md`'s "Completions" note). It reuses the SAME two callers documented above
 * (`AttemptsSubmitService`, `AttemptsSweepService`) with no extra wiring: both already
 * call `runAfterFreshPass` only for a genuinely fresh pass, in either the API process or
 * the worker process (`AttemptsWorkerModule` imports `AttemptsModule` wholesale), which is
 * exactly the "did the sweep grade this attempt too" question this task's brief asked to
 * report on — yes, and it was already covered before this task touched anything.
 */
@Injectable()
export class AttemptsPostGradingService {
  private readonly logger = new Logger(AttemptsPostGradingService.name);

  constructor(
    private readonly reviewRepository: AttemptsReviewReadRepository,
    private readonly badgesEvaluationService: BadgesEvaluationService,
    private readonly certificatesService: CertificatesService,
    private readonly scoringRebuildQueue: ScoringRebuildQueueService,
    private readonly leaderboardQueue: LeaderboardQueueService,
    private readonly pathsRepository: PathsRepository,
  ) {}

  /**
   * Runs ONLY for the call that actually performed the grading write for a PASS
   * (`AttemptsGradingService#gradeAttempt`'s `outcome: 'graded'` — never a replay's
   * `already_finalised`). `AttemptsSubmitService`'s replay path calls `certificateStep`
   * alone instead — see that method's own comment for why certificate issuance, unlike
   * badge evaluation, is safe and correct to re-run.
   */
  async runAfterFreshPass(params: {
    userId: string;
    attemptId: string;
    testId: string;
  }): Promise<{ newBadges: AttemptNewBadge[]; certificateCode: string | undefined }> {
    const newBadges = await this.evaluateBadges(params.userId);
    const certificateCode = await this.certificateStep(params.attemptId, params.testId);
    await this.enqueueScoringRebuild(params.userId);
    await this.enqueueLeaderboardMaterialise();
    await this.completePathItems(params.userId, params.testId);
    return { newBadges, certificateCode };
  }

  /** Guarded — this class's own header. Resolves the badge-name locale from the
   * student's saved profile, the same source `issueForAttempt` reads (see
   * `AttemptsReviewReadRepository#findProfileLocale`'s own comment for why that is the
   * right source, not the attempt's frozen paper locale or a request header). */
  private async evaluateBadges(userId: string): Promise<AttemptNewBadge[]> {
    try {
      const locale = (await this.reviewRepository.findProfileLocale(userId)) ?? 'uz';
      return await this.badgesEvaluationService.evaluateBadgesForUser(userId, locale);
    } catch (error) {
      this.logger.error(
        `attempts_post_grading_badges_failed userId=${userId} error=${errorMessage(error)}`,
      );
      return [];
    }
  }

  /** Guarded — this class's own header. `enqueueUserRebuild` itself validates and retries
   * (`scoring-rebuild-queue.service.ts`); a failure here means BullMQ/Redis rejected the
   * enqueue call itself, not a job that later failed. */
  private async enqueueScoringRebuild(userId: string): Promise<void> {
    try {
      await this.scoringRebuildQueue.enqueueUserRebuild(userId);
    } catch (error) {
      this.logger.error(
        `attempts_post_grading_scoring_rebuild_enqueue_failed userId=${userId} error=${errorMessage(error)}`,
      );
    }
  }

  /** Guarded — this class's own header. Debounced: `LeaderboardQueueService
   * #enqueueDebouncedMaterialise`'s fixed `jobId` + short `delay` collapse any number of
   * fresh passes inside the window into ONE pending `leaderboard.materialise` run (see
   * that method's own comment). A failure here means BullMQ/Redis rejected the enqueue
   * call itself, same posture as `enqueueScoringRebuild` above. */
  private async enqueueLeaderboardMaterialise(): Promise<void> {
    try {
      await this.leaderboardQueue.enqueueDebouncedMaterialise();
    } catch (error) {
      this.logger.error(
        `attempts_post_grading_leaderboard_enqueue_failed error=${errorMessage(error)}`,
      );
    }
  }

  /**
   * Guarded — this class's own header. `05-API.md`'s "Completions" note (P7-T9b): every
   * `learning_path_items` row, across every PUBLISHED path, that targets the test this
   * attempt just passed gets completed for `userId` in one idempotent bulk write
   * (`PathsRepository#completePublishedTestItemsForUser`'s own header has the
   * idempotency/visibility detail). Independent of badges/certificates/scoring — no
   * ordering constraint with any step above, unlike the badges-before-certificate-before-
   * rebuild chain this class's header documents. `GET /paths/{id}/progress` is the
   * durable recovery path once a failed write here is retried; there is no dedicated
   * replay endpoint for this side effect, same posture as badge evaluation.
   */
  private async completePathItems(userId: string, testId: string): Promise<void> {
    try {
      await this.pathsRepository.completePublishedTestItemsForUser(userId, testId);
    } catch (error) {
      this.logger.error(
        `attempts_post_grading_path_completions_failed userId=${userId} testId=${testId} error=${errorMessage(error)}`,
      );
    }
  }

  /** Guarded — this class's own header. `resolveCertificateCode`'s FIRST statement
   * (`findTestGrantsCertificate`) is deliberately outside that method's own `try` (see its
   * comment: the "ordinary, not a failure" no-certificate case must never log at `error`
   * level, and that read has to run before the try starts to keep it out). That leaves the
   * eligibility read unguarded at the `resolveCertificateCode` level — this wrapper closes
   * that gap for BOTH callers that need `certificateCode` alone without the rest of
   * `runAfterFreshPass`'s failure surface: the fresh-pass path here (badges have already
   * committed their `point_events` rows by the time this runs; losing the two enqueues that
   * follow would mean those points wait for the 03:00 nightly rebuild) and
   * `AttemptsSubmitService`'s row-2 replay call site (a transient throw there must degrade
   * the already-graded `200` to `certificateCode: undefined`, never turn it into a `500`). */
  async certificateStep(attemptId: string, testId: string): Promise<string | undefined> {
    try {
      return await this.resolveCertificateCode(attemptId, testId);
    } catch (error) {
      this.logger.error(
        `attempts_post_grading_certificate_step_failed attemptId=${attemptId} error=${errorMessage(error)}`,
      );
      return undefined;
    }
  }

  /**
   * Resolves `certificateCode` for a passing, graded attempt — reached via the guarded
   * `certificateStep` wrapper above from both callers: submit's replay path calling it
   * alone, and `runAfterFreshPass` (a fresh pass, the sweep) calling it as one step among
   * several. Safe to call on EVERY graded-and-passed response, not only a fresh pass:
   * `CertificatesService#issueForAttempt` is idempotent by its own `(user_id, test_id,
   * attempt_id)` unique constraint — a replay re-reads the SAME row rather than inserting
   * a second one — which is exactly what `docs/05-API.md`'s replay ruling means by
   * "`certificateCode` is stable ... re-derive on replay". `undefined` when the test does
   * not grant a certificate at all (the ORDINARY case for most passing attempts — not
   * logged, see `findTestGrantsCertificate`'s own comment) or when issuance itself fails
   * (logged loudly, degrades to `undefined`).
   */
  async resolveCertificateCode(attemptId: string, testId: string): Promise<string | undefined> {
    const grantsCertificate = await this.reviewRepository.findTestGrantsCertificate(testId);
    if (!grantsCertificate) {
      return undefined;
    }
    try {
      const certificate = await this.certificatesService.issueForAttempt(attemptId);
      return certificate.code;
    } catch (error) {
      this.logger.error(
        `attempts_post_grading_certificate_issue_failed attemptId=${attemptId} error=${errorMessage(error)}`,
      );
      return undefined;
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
