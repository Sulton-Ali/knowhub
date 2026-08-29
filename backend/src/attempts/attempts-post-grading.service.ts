import { Injectable, Logger } from '@nestjs/common';

import type { AttemptNewBadge } from '@knowhub/contracts';

import { BadgesEvaluationService } from '../badges/badges-evaluation.service';
import { CertificatesService } from '../certificates/certificates.service';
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
 * **Ordering** (hard constraint, this task): badges land BEFORE the scoring-rebuild
 * enqueue — a badge award writes its own `point_events` row, and the rebuild must see it —
 * and the scoring-rebuild enqueue happens BEFORE the (not-yet-mergeable) leaderboard
 * enqueue. Certificate issuance has no ordering constraint relative to the other two; it
 * runs last here for no reason beyond "somewhere has to be last".
 */
@Injectable()
export class AttemptsPostGradingService {
  private readonly logger = new Logger(AttemptsPostGradingService.name);

  constructor(
    private readonly reviewRepository: AttemptsReviewReadRepository,
    private readonly badgesEvaluationService: BadgesEvaluationService,
    private readonly certificatesService: CertificatesService,
    private readonly scoringRebuildQueue: ScoringRebuildQueueService,
  ) {}

  /**
   * Runs ONLY for the call that actually performed the grading write for a PASS
   * (`AttemptsGradingService#gradeAttempt`'s `outcome: 'graded'` — never a replay's
   * `already_finalised`). `AttemptsSubmitService`'s replay path calls
   * `resolveCertificateCode` alone instead — see that method's own comment for why
   * certificate issuance, unlike badge evaluation, is safe and correct to re-run.
   */
  async runAfterFreshPass(params: {
    userId: string;
    attemptId: string;
    testId: string;
  }): Promise<{ newBadges: AttemptNewBadge[]; certificateCode: string | undefined }> {
    const newBadges = await this.evaluateBadges(params.userId);
    await this.enqueueScoringRebuild(params.userId);
    this.enqueueLeaderboardMaterialise();
    const certificateCode = await this.resolveCertificateCode(params.attemptId, params.testId);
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

  /**
   * TODO(phase-6/t4-leaderboard): the intended call here is
   * `LeaderboardQueueService.enqueueMaterialise()` — it exists on the parallel
   * `phase-6/t4-leaderboard` branch (`backend/src/scoring/leaderboard-queue.service.ts`),
   * unmerged as of this task (T7). This module deliberately does not import across that
   * branch boundary (T7's instructions: "DO NOT depend on it"). Once t4 merges, inject
   * `LeaderboardQueueService` into this class's constructor and replace this method's body
   * with a guarded `await this.leaderboardQueue.enqueueMaterialise()`, the same shape as
   * `enqueueScoringRebuild` above. Left as a single, clearly marked no-op call site rather
   * than a stub queue token or a fake provider, so there is exactly one place to change and
   * nothing to un-fake.
   */
  private enqueueLeaderboardMaterialise(): void {
    // Intentionally a no-op until phase-6/t4-leaderboard merges — see doc comment above.
  }

  /**
   * Resolves `certificateCode` for a passing, graded attempt — callable standalone
   * (submit's replay path) or as part of `runAfterFreshPass` (a fresh pass, the sweep).
   * Safe to call on EVERY graded-and-passed response, not only a fresh pass:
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
