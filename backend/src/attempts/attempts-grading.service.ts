import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { ErrorCode, type AttemptStatus, type QuestionType } from '@knowhub/contracts';

import type { Env } from '../config/env.schema';
import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { throwAttemptsDomainError } from './attempts-domain.error';
import {
  AttemptsGradingReadRepository,
  type GradingAnswerRow,
} from './attempts-grading-read.repository';
import {
  AttemptsGradingWriteRepository,
  type MarkAnswerRow,
} from './attempts-grading-write.repository';
import { AttemptsGradingRepository } from './attempts-grading.repository';
import { AttemptsMarkingService } from './attempts-marking.service';

/**
 * T6-E2 — the ONE grading transaction: lock, re-check, read the frozen paper/answers/
 * correct-option-id set, mark every answered question through `AttemptsMarkingService`,
 * write the marks, total the score, and award points on a pass. Everything this loop
 * calls (the four SQL statements in `attempts-grading-write.repository.ts`, the
 * per-question dispatch in `attempts-marking.service.ts`, the safe reads in
 * `attempts-grading-read.repository.ts`) is built and documented elsewhere; this file
 * only drives them, in order, on one executor.
 *
 * Reads the paper's shape from `AttemptsGradingReadRepository` (safe — no protected
 * column) and the correct-option-id set from `AttemptsGradingRepository#findCorrectOptionIds`
 * (the one genuinely secret read this loop needs, on the SAME executor) and merges the
 * two by `attemptQuestionId` before handing each question to `AttemptsMarkingService`
 * (owner ruling, 2026-08-22 — see both repositories' own headers for why the secret read
 * lives in the file already authorised for it rather than in the safe one).
 *
 * The on-time-vs-late half of the submit-precedence table (docs/05-API.md rows 4 and 5) is
 * decided HERE, not by the caller, and only after `lockAttemptForGrading` has returned —
 * see `GradeAttemptParams.trigger` and the re-check in `gradeAttempt`. An earlier version
 * took the terminal `status` as a parameter; a caller that computed it before blocking on
 * `FOR UPDATE` could grade a by-then-late attempt as `submitted`, which is exactly what
 * AGENTS.md hard rule 4 forbids.
 *
 * NOT built here (owner scope split, see this change's PR report): `POST
 * /attempts/{id}/submit` itself and its `Idempotency-Key` handling, which decide the HTTP
 * status (`200` vs `410`) from the `status` this service returns. Likewise `attempts.sweep`
 * (the deadline-sweep job) is not built here; `trigger: 'sweep'` and the
 * `owner: 'unchecked'` case below exist so that job can call this same service unchanged
 * once it lands (task instruction — "design for that, but do not write it").
 */

export type GradeAttemptOwner = { userId: string } | 'unchecked';

export type GradeAttemptTrigger = 'submit' | 'sweep';

export type GradeAttemptParams = {
  attemptId: string;
  /**
   * The ownership check this service performs itself — the write repository's
   * `lockAttemptForGrading` deliberately does not (see its own doc comment). A mismatch
   * maps to the SAME `NOT_FOUND` as every other attempts endpoint's existence-opacity rule
   * (docs/05-API.md § Errors) — never a `403`, so a caller cannot learn "this attempt
   * exists but is not yours" apart from "this attempt does not exist".
   *
   * A discriminated union, not `string | null` (owner ruling, 2026-08-22, review round 1
   * MAJOR C): `null` is what an expired session, a refactor, or a stale
   * `req.user?.id ?? null` copy-paste produces BY ACCIDENT, and nothing in `string | null`
   * distinguishes "no owner to check, on purpose" from "I forgot to pass one" — a caller
   * that silently drops the check would ship a submit endpoint that grades anyone's
   * attempt as if it owned it. `'unchecked'` cannot arise by accident the same way: it is
   * a literal a caller must type deliberately, so skipping the check is a visible,
   * grep-able decision at the call site rather than a value optional chaining can produce
   * on its own. `attempts.sweep` (not built by this task) is the one caller expected to
   * use `'unchecked'` — it grades attempts on nobody's request, so there is no owner to
   * check against.
   */
  owner: GradeAttemptOwner;
  /**
   * WHO asked for this grading — and the only timing input this service takes from its
   * caller. It deliberately does NOT take the terminal `status`, because the caller cannot
   * know it yet: an on-time/late decision made before `lockAttemptForGrading` returns can
   * be stale by the time it does. See `gradeAttempt` for the re-check this drives.
   *
   * - `'submit'` — `POST /attempts/{id}/submit`. Grades into `'submitted'` or `'expired'`
   *   depending on the deadline as re-read UNDER the lock (docs/05-API.md submit-precedence
   *   rows 4 and 5), and stamps `submitted_at` EITHER WAY: "a late submit is still a
   *   submit" (docs/04-DATA-MODEL.md § 7, owner ruling 2026-08-21).
   * - `'sweep'` — the `attempts.sweep` job. Always grades into `'expired'` and never stamps
   *   `submitted_at`: nobody pressed submit, which is the one thing `submitted_at IS NULL`
   *   on a graded attempt is allowed to mean (same ruling).
   *
   * The two callers "pass opposite answers" for `submitted_at` (that ruling's own words),
   * and this discriminator is what makes the pair structural rather than a boolean either
   * one could set the wrong way.
   */
  trigger: GradeAttemptTrigger;
};

export type GradedOutcome = {
  outcome: 'graded';
  status: AttemptStatus;
  pointsAwarded: number;
  /** The raw stored `numeric(5,2)` string — see `FinalisedAttemptRow.scorePercent`. */
  scorePercent: string;
  passed: boolean;
  /** Points added to the ledger by THIS call — `tests.points_reward` on a first pass,
   * `0` on a fail (docs/04-DATA-MODEL.md § 7, "`pointsEarned` is always `0` when `passed`
   * is `false`") and `0` if `awardPoints` found an award already there
   * (`inserted: false` — see its own doc comment for why that should not be reachable
   * through THIS service's own status re-check, and is still handled honestly rather
   * than assumed away). */
  pointsEarned: number;
};

export type AlreadyFinalisedOutcome = {
  /** The attempt was not `in_progress` when the lock resolved — either it was already
   * graded before this call started, or a concurrent grader committed first while this
   * call was blocked on `FOR UPDATE`. Nothing was written; `status` is the attempt's
   * CURRENT status, for a caller (submit's row 2/3, docs/05-API.md) to build "the
   * ORIGINAL result" from instead of re-grading. */
  outcome: 'already_finalised';
  status: AttemptStatus;
};

export type GradeAttemptResult = GradedOutcome | AlreadyFinalisedOutcome;

/**
 * `markAnswers` (T6-E1) updated fewer rows than this loop gave it. Its own doc comment is
 * explicit that a short count means a row vanished mid-transaction and that the METHOD
 * does not guess what to do about it — this class is this SERVICE's deliberate answer:
 * fail the whole grading transaction loudly rather than finalise a score built from a
 * mark that silently never landed. Nothing the client did causes this, so there is no
 * documented `ErrorCode` for it and the global exception filter maps it to
 * `500 INTERNAL_ERROR` — the same category as `AttemptSnapshotIncompleteError` and
 * `MultiChoiceNoCorrectOptionsError` (`attempts-domain.error.ts`).
 */
export class GradingAnswerRowVanishedError extends Error {
  constructor(attemptId: string, expected: number, actual: number) {
    super(
      `gradeAttempt ${attemptId}: markAnswers updated ${actual} row(s), expected ${expected} — a row vanished mid-transaction`,
    );
    this.name = 'GradingAnswerRowVanishedError';
  }
}

/**
 * `finaliseAttempt` returned no row even though this service's OWN re-check, moments
 * earlier in the SAME transaction, found the attempt still `in_progress`. That should be
 * impossible: `lockAttemptForGrading`'s `FOR UPDATE` lock is held continuously from the
 * re-check to this call, and nothing in between changes `test_attempts.status`. A
 * data-integrity bug, not a client condition — no `ErrorCode`, mapped `500
 * INTERNAL_ERROR`, same category as the error above.
 */
export class GradingFinaliseRaceError extends Error {
  constructor(attemptId: string) {
    super(
      `gradeAttempt ${attemptId}: finaliseAttempt returned no row despite the in_progress re-check inside the same locked transaction`,
    );
    this.name = 'GradingFinaliseRaceError';
  }
}

/**
 * `findCorrectOptionIds` (T6-E2) returned no entry for an ANSWERED `single_choice`,
 * `true_false` or `multi_choice` question — its frozen option rows exist
 * (`findGradingPaper` already checked that), but none of them is marked correct.
 * Falling back to an empty correct-option set here would be wrong, not merely
 * unnecessary: `attempt-marking.ts`'s exact-set comparison treats "0 selected" against
 * "0 correct" as a MATCH, so a student who cleared their answer (an ordinary write for
 * these types) would be silently marked `isCorrect: true` with FULL points — a wrong
 * grade in the student's favour, from corrupted authoring data, with no signal anywhere.
 * `multi_choice` already refuses this exact input via `MultiChoiceNoCorrectOptionsError`
 * (docs/04-DATA-MODEL.md § 7: grading "must fail loudly … rather than silently score the
 * question"); this class applies the SAME principle uniformly, in the SERVICE, to all
 * three option-based types, before any of them ever reaches the pure marking formula.
 *
 * Provenance, stated exactly: the `multi_choice` half is the owner's 2026-08-10 ruling.
 * Extending it to `single_choice`/`true_false` was PROPOSED in a review round (T6-E2
 * round 2, 2026-08-22, item 3), derived from the exact-set rule the owner had already
 * ruled on, and the owner CONFIRMED it on 2026-08-22. All three option-based types now
 * refuse by owner ruling, and docs/04-DATA-MODEL.md § 7 says so in the same words.
 *
 * Deliberately NOT thrown for `short_answer`: that type legitimately has zero frozen
 * options (its correctness lives in the frozen answer key instead), so a missing entry
 * there is the NORMAL case, not a corruption signal — `findCorrectOptionIds` never
 * returns an entry for it at all, by construction.
 *
 * The two frozen tables involved are named in `attempts-grading.repository.ts`, the file
 * authorised to read them. This one deliberately does NOT name them, even in prose:
 * `scripts/guards.sh` grants it only the token-scoped exemption, which self-revokes the
 * moment the file mentions a protected table — and that revocation is the guard working,
 * not a false positive to be widened away.
 *
 * Nothing the client did causes this — a teacher-authoring bug or a snapshot-freeze bug,
 * not a client condition — so there is no documented `ErrorCode` and the global exception
 * filter maps it to `500 INTERNAL_ERROR`, same category as the two errors above.
 */
export class GradingCorrectOptionsMissingError extends Error {
  constructor(attemptQuestionId: string, questionType: QuestionType) {
    super(
      `gradeAttempt: attempt_question ${attemptQuestionId} (type=${questionType}) has frozen options but none marked correct — refusing to grade an answered question against an empty correct set`,
    );
    this.name = 'GradingCorrectOptionsMissingError';
  }
}

/**
 * Exhaustive over `QuestionType` on purpose, matching `attempts-snapshot-invariant.ts`'s
 * own reasoning for the same decision: a fifth question type added later and left
 * unhandled here is a COMPILE error (`questionType satisfies never`), not a silent
 * pass-through. The negative form this replaces (`!== 'short_answer'`) would have
 * absorbed a new type into the refusing branch with nothing to notice it — and the check
 * it gates is the owner's 2026-08-22 ruling, which is exactly the kind of rule a later
 * reader must not be able to narrow by accident (review round 3, both reviewers).
 */
function isOptionBased(questionType: QuestionType): boolean {
  switch (questionType) {
    case 'single_choice':
    case 'multi_choice':
    case 'true_false':
      return true;
    case 'short_answer':
      return false;
    default:
      questionType satisfies never;
      throw new Error(`isOptionBased: unhandled question type ${String(questionType)}`);
  }
}

@Injectable()
export class AttemptsGradingService {
  constructor(
    @Inject(DRIZZLE) private readonly dbClient: DbClient,
    private readonly writeRepository: AttemptsGradingWriteRepository,
    private readonly readRepository: AttemptsGradingReadRepository,
    private readonly gradingRepository: AttemptsGradingRepository,
    private readonly markingService: AttemptsMarkingService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async gradeAttempt(params: GradeAttemptParams): Promise<GradeAttemptResult> {
    return this.dbClient.db.transaction(async (tx) => {
      const locked = await this.writeRepository.lockAttemptForGrading(tx, params.attemptId);
      if (!locked || (params.owner !== 'unchecked' && locked.userId !== params.owner.userId)) {
        throwAttemptsDomainError(ErrorCode.NOT_FOUND);
      }

      // The load-bearing half of the concurrency guard — see
      // `attempts-grading-write.repository.ts#lockAttemptForGrading`'s own doc comment.
      // A grader that reaches this point after another one committed first sees the
      // winner's FINAL status here, never the stale `in_progress` it started from, and
      // must stop rather than write over an already-graded attempt.
      if (locked.status !== 'in_progress') {
        return { outcome: 'already_finalised', status: locked.status };
      }

      // AGENTS.md hard rule 4 — the deadline is re-checked AT the write, from the server
      // clock, and this is the only place that can honestly do it. `now` is read AFTER
      // `lockAttemptForGrading` resolved, on purpose: a caller that decided "on time"
      // before calling could have been blocked on `FOR UPDATE` behind another grader for
      // arbitrarily long, and would then grade a now-late attempt as `submitted`. That is
      // why `GradeAttemptParams` carries a `trigger` and not a `status` — see its comment.
      const now = new Date();
      // `deadlineAt !== null` FIRST, never a bare `now > deadlineAt`: an untimed test
      // stores NULL, and in JavaScript `now > null` coerces null to 0 and is always true,
      // which would expire every untimed attempt (docs/05-API.md, submit-precedence row 4:
      // "an explicit `deadlineAt !== null` guard is REQUIRED"; the same guard is written
      // out at `attempts-answers.service.ts`'s deadline check).
      const graceMs = this.config.get('ATTEMPT_SUBMIT_GRACE_SECONDS', { infer: true }) * 1000;
      const pastDeadline =
        locked.deadlineAt !== null && now.getTime() > locked.deadlineAt.getTime() + graceMs;

      // The sweep only ever expires; a submit expires only if it is genuinely late
      // (docs/05-API.md submit-precedence rows 4 and 5). `submitted_at` follows the
      // TRIGGER, not the status — a late submit is still a submit and stamps it, while the
      // sweep never does (docs/04-DATA-MODEL.md § 7, owner ruling 2026-08-21).
      const status: Extract<AttemptStatus, 'submitted' | 'expired'> =
        params.trigger === 'sweep' || pastDeadline ? 'expired' : 'submitted';
      const markSubmitted = params.trigger === 'submit';

      const [paper, answers] = await Promise.all([
        this.readRepository.findGradingPaper(tx, params.attemptId),
        this.readRepository.findRecordedAnswers(tx, params.attemptId),
      ]);

      // The ONE secret read this loop needs — see this class's own header for why it
      // lives in `AttemptsGradingRepository` rather than in the safe read repository
      // above, on the SAME executor as everything else in this transaction.
      const correctOptionRows = await this.gradingRepository.findCorrectOptionIds(
        tx,
        paper.map((question) => question.attemptQuestionId),
      );
      const correctOptionsByQuestion = new Map<string, string[]>(
        correctOptionRows.map((row) => [row.attemptQuestionId, row.correctOptionIds]),
      );

      const answersByQuestion = new Map<string, GradingAnswerRow>(
        answers.map((answer) => [answer.attemptQuestionId, answer]),
      );

      const markRows: MarkAnswerRow[] = [];
      for (const question of paper) {
        const answer = answersByQuestion.get(question.attemptQuestionId);
        // Unanswered — no `attempt_answers` row to mark, and none is written here
        // (docs/04-DATA-MODEL.md § 7, "Unanswered questions get no `attempt_answers`
        // row"). It still contributes 0 to the score: `finaliseAttempt` sums only the
        // rows that exist.
        if (!answer) {
          continue;
        }

        const correctOptionIds = correctOptionsByQuestion.get(question.attemptQuestionId);
        // A missing entry for an OPTION-BASED type means the frozen options exist (see
        // findGradingPaper's own existence check) but none is marked correct — `?? []`
        // would silently award full marks to a cleared answer (review round 2, item 3;
        // see GradingCorrectOptionsMissingError's own doc comment). `short_answer`
        // legitimately has no entry here at all — its correctness lives in the answer
        // key, not in options — so it is excluded from this check on purpose.
        if (correctOptionIds === undefined && isOptionBased(question.questionType)) {
          throw new GradingCorrectOptionsMissingError(
            question.attemptQuestionId,
            question.questionType,
          );
        }

        const result = await this.markingService.markQuestion(tx, {
          attemptQuestionId: question.attemptQuestionId,
          questionType: question.questionType,
          pointsPossible: question.pointsPossible,
          correctOptionIds: correctOptionIds ?? [],
          selectedOptionIds: answer.selectedOptionIds,
          textAnswer: answer.textAnswer,
        });

        markRows.push({
          attemptQuestionId: question.attemptQuestionId,
          isCorrect: result.isCorrect,
          pointsAwarded: result.pointsAwarded,
        });
      }

      const updatedCount = await this.writeRepository.markAnswers(tx, params.attemptId, markRows);
      if (updatedCount !== markRows.length) {
        throw new GradingAnswerRowVanishedError(params.attemptId, markRows.length, updatedCount);
      }

      const finalised = await this.writeRepository.finaliseAttempt(tx, {
        attemptId: params.attemptId,
        status,
        markSubmitted,
      });
      if (!finalised) {
        throw new GradingFinaliseRaceError(params.attemptId);
      }

      let pointsEarned = 0;
      if (finalised.passed) {
        const award = await this.writeRepository.awardPoints(tx, params.attemptId);
        pointsEarned = award.inserted ? award.points : 0;
      }

      return {
        outcome: 'graded',
        status: finalised.status,
        pointsAwarded: finalised.pointsAwarded,
        scorePercent: finalised.scorePercent,
        passed: finalised.passed,
        pointsEarned,
      };
    });
  }
}
