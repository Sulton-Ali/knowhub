import { Inject, Injectable, Logger } from '@nestjs/common';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { AttemptsSweepRepository } from './attempts-sweep.repository';
import { ATTEMPTS_SWEEP_BATCH_SIZE } from './attempts-sweep.constants';
import { AttemptsGradingService } from './attempts-grading.service';

/**
 * T8-A — `attempts.sweep`'s SERVICE half: expire and grade abandoned attempts (roadmap
 * `docs/06-ROADMAP.md:188`). NOT built here (owner scope split — see this task's own
 * instructions): the BullMQ queue, job, processor and scheduler that call `sweepOnce`
 * periodically. That is a separate follow-up task.
 *
 * **The single most important rule this file follows**
 * (docs/04-DATA-MODEL.md:1203-1216): every due attempt is graded through
 * `AttemptsGradingService.gradeAttempt({ attemptId, owner: 'unchecked', trigger: 'sweep' })`
 * — the SAME locked, re-checked, conditionally-updated transaction a submit uses. This
 * file never issues its own grading `UPDATE`. Doing so "would silently reopen this exact
 * race — a submit and a sweep are the most likely double-grade in production, since both
 * fire near the same deadline" (the doc's own words).
 *
 * **Selecting due attempts takes no lock** (design settled by the task instructions, per
 * docs/04-DATA-MODEL.md:1213-1216 leaving the lock mode to this task): `gradeAttempt`
 * locks each attempt individually, in its own transaction, with a plain `FOR UPDATE` — so
 * the batch never holds a lock across attempts, and a live submit holding one row delays
 * only that attempt, never the rest of the sweep.
 *
 * **The `abandoned` escape hatch** (docs/04-DATA-MODEL.md:936-946): when `gradeAttempt`
 * throws — a bug, a missing snapshot row, anything that stops the attempt from being
 * gradeable — this service cannot write `expired` without a score (`graded_has_score`
 * forbids it) and must not leave the attempt `in_progress` either
 * (`one_active_attempt_per_test` would then lock the student out of the test
 * permanently). It marks the attempt `abandoned` instead, through
 * `AttemptsSweepRepository`'s own locked, re-checked, conditionally-updated write (see
 * that file's header for why this is a SEPARATE statement from `gradeAttempt`'s, not a
 * change to it), and logs the failure loudly. It never fabricates a score.
 */

export type SweepResult = {
  /** How many attempts `findDueAttemptIds` returned this run. */
  due: number;
  /** Graded into `expired` by `gradeAttempt` — a real score, not a zeroed one. */
  expired: number;
  /** `gradeAttempt` found the attempt already moved off `in_progress` by a concurrent
   * writer (almost always a racing submit) — skipped, not an error. */
  alreadyFinalised: number;
  /** `gradeAttempt` threw. Marked `abandoned` with a NULL score through the escape
   * hatch, and logged loudly (see `markAbandoned` below). */
  abandoned: number;
};

@Injectable()
export class AttemptsSweepService {
  private readonly logger = new Logger(AttemptsSweepService.name);

  constructor(
    @Inject(DRIZZLE) private readonly dbClient: DbClient,
    private readonly sweepRepository: AttemptsSweepRepository,
    private readonly gradingService: AttemptsGradingService,
  ) {}

  /**
   * One batch of the sweep (`ATTEMPTS_SWEEP_BATCH_SIZE` attempts at most). The caller
   * (the future BullMQ job) decides how often and whether to loop; this method makes no
   * assumption about that.
   */
  async sweepOnce(): Promise<SweepResult> {
    const dueAttemptIds = await this.sweepRepository.findDueAttemptIds(ATTEMPTS_SWEEP_BATCH_SIZE);

    const result: SweepResult = {
      due: dueAttemptIds.length,
      expired: 0,
      alreadyFinalised: 0,
      abandoned: 0,
    };

    for (const attemptId of dueAttemptIds) {
      await this.sweepOne(attemptId, result);
    }

    return result;
  }

  private async sweepOne(attemptId: string, result: SweepResult): Promise<void> {
    try {
      const graded = await this.gradingService.gradeAttempt({
        attemptId,
        owner: 'unchecked',
        trigger: 'sweep',
      });

      if (graded.outcome === 'graded') {
        result.expired += 1;
      } else {
        // `already_finalised` — a concurrent submit (or an earlier sweep pass) won the
        // race. Nothing was written by `gradeAttempt`; skip it and count it, never treat
        // it as an error.
        result.alreadyFinalised += 1;
      }
    } catch (error) {
      // Nothing the client did causes a gradeAttempt failure reached through THIS
      // trigger — `owner: 'unchecked'` skips the ownership check, and the only other
      // domain error it can throw here (`NOT_FOUND`) means the attempt row itself is
      // gone. Every case is "cannot grade this attempt", so it is logged loudly and
      // escalated to the abandoned escape hatch uniformly, never re-thrown to stop the
      // batch: one ungradeable attempt must not stop every other due attempt this run
      // could otherwise expire.
      this.logger.error(
        `attempts_sweep_grade_failed attemptId=${attemptId} error=${errorMessage(error)}`,
      );

      const abandoned = await this.markAbandoned(attemptId);
      if (abandoned) {
        result.abandoned += 1;
      } else {
        // A concurrent writer finalised the attempt (into something other than
        // `abandoned`) between `gradeAttempt`'s failure and this write — nothing to
        // abandon, and nothing left `in_progress` either.
        result.alreadyFinalised += 1;
      }
    }
  }

  /**
   * The `abandoned` escape hatch's own locked, re-checked, conditionally-updated write —
   * see `AttemptsSweepRepository`'s header for why this is two statements of ONE
   * transaction opened here, not a call into `AttemptsGradingWriteRepository`. Returns
   * `true` only when THIS call actually wrote `abandoned`; `false` when the row was
   * already gone or had already moved off `in_progress` by the time the lock resolved.
   */
  private async markAbandoned(attemptId: string): Promise<boolean> {
    return this.dbClient.db.transaction(async (tx) => {
      const locked = await this.sweepRepository.lockAttemptForAbandon(tx, attemptId);
      if (!locked || locked.status !== 'in_progress') {
        return false;
      }

      const finalised = await this.sweepRepository.finaliseAbandoned(tx, attemptId);
      if (!finalised) {
        // Structurally impossible against real Postgres while the `FOR UPDATE` lock
        // `lockAttemptForAbandon` just took is held continuously through this same
        // transaction — the same reasoning as `GradingFinaliseRaceError`
        // (`attempts-grading.service.ts`). Thrown rather than silently folded into
        // `alreadyFinalised`: a data-integrity bug should surface loudly, not be
        // misreported as an ordinary skip.
        throw new SweepAbandonRaceError(attemptId);
      }
      return true;
    });
  }
}

/**
 * `finaliseAbandoned` returned no row even though `lockAttemptForAbandon`, moments earlier
 * in the SAME transaction, found the attempt still `in_progress`. Same category as
 * `AttemptsGradingService`'s `GradingFinaliseRaceError` — a data-integrity bug, not a
 * condition either the client or a legitimate concurrent grader can cause.
 */
export class SweepAbandonRaceError extends Error {
  constructor(attemptId: string) {
    super(
      `attempts.sweep ${attemptId}: finaliseAbandoned returned no row despite lockAttemptForAbandon reporting in_progress moments earlier in the same locked transaction`,
    );
    this.name = 'SweepAbandonRaceError';
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}
