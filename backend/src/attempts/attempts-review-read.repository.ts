import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';

import type { AttemptStatus, LocaleCode } from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { tests } from '../db/schema/assessment.schema';
import { attempt_answers, attempt_questions, test_attempts } from '../db/schema/attempts.schema';
import { user_profiles } from '../db/schema/identity.schema';
import { point_events } from '../db/schema/scoring.schema';

/**
 * T7-A: the SAFE reads that build a submitted attempt's response body — the graded totals,
 * the frozen paper's prompts, the student's own recorded answers and marks, the test's
 * reveal setting, and what the ledger already awarded for this attempt. Nothing here is an
 * answer key.
 *
 * This file holds NO protected column and deliberately names none of the five protected
 * TABLES (`scripts/guards.sh`'s `protected_table_pattern`), so its place on
 * `correctness_token_scoped_allowlist` is granted on a premise the gate re-tests on every
 * run rather than trusting from list membership. The only reason it needs that list at all
 * is `attempt_answers.is_correct` — the STUDENT'S OWN mark, which AGENTS.md hard rule 3
 * does not protect (it protects the correct ANSWER), the same category as
 * `attempts-grading-write.repository.ts`'s write of the same column.
 *
 * The genuinely secret half of a review — which option was correct, the answer key's
 * readable text, the explanation — comes from `attempts-grading.repository.ts`, the one
 * file authorised for it (owner ruling, 2026-08-22, applied again here: put the secret read
 * in the file already exempt rather than create a second exempt file).
 *
 * **Every method here assumes the caller has already established that the attempt is not
 * `in_progress`.** That check is `AttemptsSubmitService`'s, and docs/05-API.md is explicit
 * that it must come BEFORE any such read, not alongside it. Nothing in this file re-checks
 * it, because a repository that quietly enforced it would let a caller skip stating the
 * rule — but nothing here is secret either, so the failure mode of getting it wrong is a
 * premature score, not a leaked key.
 */

export type GradedAttemptRow = {
  userId: string;
  /** T7: which test this attempt belongs to — the post-grading orchestration needs it to
   * check `tests.grants_certificate` and to call `CertificatesService#issueForAttempt`
   * without a caller having to carry a `testId` it did not otherwise need. Additive only:
   * `AttemptsReviewService` (T9) reads the same row and ignores this field. */
  testId: string;
  status: AttemptStatus;
  locale: LocaleCode;
  /** The raw stored `numeric(5,2)`, or `null` on an `abandoned` attempt that was never
   * scored (`graded_has_score` does not constrain that status — docs/04-DATA-MODEL.md § 7). */
  scorePercent: string | null;
  passed: boolean | null;
  pointsAwarded: number | null;
  pointsPossible: number;
};

export type ReviewPaperRow = {
  attemptQuestionId: string;
  questionId: string;
  /** The FROZEN prompt (`attempt_questions.prompt`), never a live read of the authoring
   * translation table — a teacher editing mid-attempt must not change what the student was
   * asked. (Naming that table here would revoke this file's token-scoped guard exemption,
   * which is the guard working: this file must not be able to reach it.) */
  prompt: string;
  pointsPossible: number;
};

export type ReviewAnswerRow = {
  attemptQuestionId: string;
  selectedOptionIds: string[];
  textAnswer: string | null;
  isCorrect: boolean | null;
  pointsAwarded: number | null;
};

export type RevealSettingsRow = {
  revealAnswers: 'never' | 'after_submit' | 'after_test_closes';
  availableTo: Date | null;
};

@Injectable()
export class AttemptsReviewReadRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  /** The graded totals the response body is built from, plus the owner and locale the
   * caller checks and resolves explanations with. */
  async findGradedAttempt(attemptId: string): Promise<GradedAttemptRow | undefined> {
    const [row] = await this.dbClient.db
      .select({
        userId: test_attempts.userId,
        testId: test_attempts.testId,
        status: test_attempts.status,
        locale: test_attempts.locale,
        scorePercent: test_attempts.scorePercent,
        passed: test_attempts.passed,
        pointsAwarded: test_attempts.pointsAwarded,
        pointsPossible: test_attempts.pointsPossible,
      })
      .from(test_attempts)
      .where(eq(test_attempts.id, attemptId));
    if (!row) {
      return undefined;
    }
    return { ...row, status: row.status as AttemptStatus, locale: row.locale as LocaleCode };
  }

  /**
   * The frozen paper in sort order. `id` is the tiebreaker behind `sort_order` because
   * `attempt_questions` is unique on `(attempt_id, question_id)` only — a tie is possible
   * and `ORDER BY sort_order` alone would be nondeterministic across reads, which on a
   * re-readable endpoint means the same attempt could list its questions in two different
   * orders (T6-E2 review round 4 found the same hazard in a test fixture).
   */
  async findReviewPaper(attemptId: string): Promise<ReviewPaperRow[]> {
    return this.dbClient.db
      .select({
        attemptQuestionId: attempt_questions.id,
        questionId: attempt_questions.questionId,
        prompt: attempt_questions.prompt,
        pointsPossible: attempt_questions.pointsPossible,
      })
      .from(attempt_questions)
      .where(eq(attempt_questions.attemptId, attemptId))
      .orderBy(asc(attempt_questions.sortOrder), asc(attempt_questions.id));
  }

  /**
   * The student's own answers and the marks grading gave them. Unanswered questions have
   * no row here at all, so the caller derives them from a paper entry with no match —
   * docs/05-API.md: such a question appears with an empty `yourAnswer` and
   * `pointsAwarded: 0`, "derived from `attempt_questions LEFT JOIN attempt_answers`".
   */
  async findReviewAnswers(attemptId: string): Promise<ReviewAnswerRow[]> {
    return this.dbClient.db
      .select({
        attemptQuestionId: attempt_answers.attemptQuestionId,
        selectedOptionIds: attempt_answers.selectedOptionIds,
        textAnswer: attempt_answers.textAnswer,
        isCorrect: attempt_answers.isCorrect,
        pointsAwarded: attempt_answers.pointsAwarded,
      })
      .from(attempt_answers)
      .where(eq(attempt_answers.attemptId, attemptId));
  }

  /** The test's reveal setting and closing date, reached through the attempt so no caller
   * has to carry a `testId` it did not otherwise need. */
  async findRevealSettings(attemptId: string): Promise<RevealSettingsRow | undefined> {
    const [row] = await this.dbClient.db
      .select({ revealAnswers: tests.revealAnswers, availableTo: tests.availableTo })
      .from(test_attempts)
      .innerJoin(tests, eq(test_attempts.testId, tests.id))
      .where(eq(test_attempts.id, attemptId));
    return row;
  }

  /**
   * What the ledger already holds for THIS attempt — how a replay reports the ORIGINAL
   * `pointsEarned` (docs/05-API.md submit-precedence row 2, "the ORIGINAL result").
   * `gradeAttempt` awards nothing on a replay, so the number cannot come from the grading
   * call; it has to be read back. `source_id` is the attempt and `source_type` is
   * `'test_attempt'` (what `awardPoints` inserts); `idempotent_award` is unique over
   * `(user_id, source_type, source_id)`, so there is at most one row.
   */
  async findAwardedPoints(userId: string, attemptId: string): Promise<number> {
    const [row] = await this.dbClient.db
      .select({ points: point_events.points })
      .from(point_events)
      .where(
        and(
          eq(point_events.userId, userId),
          eq(point_events.sourceType, 'test_attempt'),
          eq(point_events.sourceId, attemptId),
        ),
      );
    return row?.points ?? 0;
  }

  /**
   * T7: gates whether the post-grading orchestration is even allowed to call
   * `CertificatesService#issueForAttempt` at all. `issueForAttempt` itself throws a plain
   * (non-domain) `Error` when `!test.grantsCertificate` — correct for a caller that knows
   * a certificate is expected and treats the throw as a bug, wrong for a caller that has
   * no idea yet, where "this test does not grant one" is the ORDINARY case for most
   * passing attempts, not a failure to log loudly. This one-column read is what lets the
   * ordinary case take a quiet branch instead of a caught exception.
   */
  async findTestGrantsCertificate(testId: string): Promise<boolean> {
    const [row] = await this.dbClient.db
      .select({ grantsCertificate: tests.grantsCertificate })
      .from(tests)
      .where(eq(tests.id, testId));
    return row?.grantsCertificate ?? false;
  }

  /**
   * T7: the locale badge-name translations resolve against for `newBadges` — the SAME
   * source `CertificatesService#issueForAttempt` reads for a certificate's holder-facing
   * locale (`certificates.repository.ts#findProfileLocale`), not the attempt's own frozen
   * `locale` (the language the PAPER was taken in) and not a request's `Accept-Language`
   * header (which the sweep, having no HTTP request, does not have). A badge name is a
   * property of the STUDENT, not of one test attempt, so it follows the student's saved
   * preference. `undefined` when no `user_profiles` row exists yet — the caller falls
   * back to `'uz'`, mirroring `certificates.service.ts`'s own `studentLocale ?? 'uz'`.
   */
  async findProfileLocale(userId: string): Promise<LocaleCode | undefined> {
    const [row] = await this.dbClient.db
      .select({ locale: user_profiles.locale })
      .from(user_profiles)
      .where(eq(user_profiles.userId, userId));
    return row?.locale as LocaleCode | undefined;
  }
}
