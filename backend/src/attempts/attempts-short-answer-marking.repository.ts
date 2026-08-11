import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';

import type { DbExecutor } from '../audit/audit.repository';

/**
 * The `short_answer` half of T6-D's per-question marking engine (docs/04-DATA-MODEL.md § 7,
 * owner ruling 2026-08-10, "Short-answer marking runs in SQL"). This is the ONLY place in
 * the codebase permitted to reference `attempt_question_answer_keys.answer_norm` for actual
 * MATCHING — not `attempts-grading.repository.ts`'s `findGradingKeysForAttemptQuestionIds`,
 * which pulls `answerNorm` into Node for a different (T6-A) purpose; that is flagged as its
 * own tension, out of this task's scope to fix or reuse.
 *
 * The match runs ENTIRELY inside Postgres: `answer_norm` never crosses into Node at all —
 * stricter than ADR-007 requires, which only demands the client never see it. Only a
 * boolean (`matched`) leaves this method. `scripts/guards.sh`'s secret-column grep still
 * flags this file (it references the literal `answer_norm` column), so it is on that
 * script's allow-list under a new category: SQL-ONLY MATCH — the value is compared
 * server-side and never extracted, stricter than the existing GRADING READ category.
 *
 * `matchShortAnswer` takes an `executor` that MUST be an open transaction (T6-E's grading
 * transaction) — there is no default falling back to `this.dbClient.db`, unlike the
 * house's usual optional-executor pattern (`audit.repository.ts`,
 * `attempts-snapshot-write.repository.ts`): a bare `SAVEPOINT` command has nothing to
 * attach to outside a transaction and Postgres rejects it.
 *
 * SAVEPOINT / statement_timeout mechanics (docs/04-DATA-MODEL.md § 7, verified against
 * Postgres 18.4 — read this before touching the ordering below):
 *
 * 1. `SAVEPOINT` first, then `SET LOCAL statement_timeout = '250ms'` right after entering
 *    it — never the other order.
 * 2. On success: `RELEASE SAVEPOINT`, THEN an explicit `SET LOCAL statement_timeout TO
 *    DEFAULT`. `RELEASE` (unlike `ROLLBACK TO SAVEPOINT`) does NOT revert a `SET LOCAL`
 *    made inside the savepoint, so without this explicit reset the 250ms timeout would
 *    silently persist into every later statement of the SAME grading transaction — the
 *    next questions' matches, the `attempt_answers` writes, the `test_attempts` update,
 *    the `point_events` insert.
 * 3. On failure (a timed-out or invalid regex, or any other error): `ROLLBACK TO
 *    SAVEPOINT`, THEN `RELEASE SAVEPOINT` (same name). That DOES revert the `SET LOCAL`
 *    change along with the one failed match attempt, so no explicit statement_timeout
 *    reset is needed on this path. The `RELEASE` after it is NOT optional, even though
 *    `ROLLBACK TO SAVEPOINT` already undid the failed statement: Postgres does not drop
 *    the savepoint itself on a `ROLLBACK TO` — it stays defined, so the next question's
 *    `SAVEPOINT attempts_short_answer_match` would SHADOW it rather than reuse the slot,
 *    and a grading transaction with N failed matches would accumulate N live savepoints
 *    (verified against Postgres 18.4: a second `RELEASE` by the same name is needed after
 *    a second `ROLLBACK TO` before a third `RELEASE` reports "does not exist"). `RELEASE`
 *    right after `ROLLBACK TO` keeps exactly one savepoint per question, released or
 *    rolled back, matching docs/04-DATA-MODEL.md § 7. This question then scores no match
 *    (0 / not correct); the failure is logged loudly (attempt_question id and Postgres
 *    error code only — never the student's answer text or the key, which is exactly the
 *    secret this file exists to keep out of the log) and grading proceeds to the next
 *    question.
 *
 *    This ROLLBACK-then-RELEASE pair is itself wrapped in an inner try/catch. If the
 *    success-path `RELEASE SAVEPOINT` (step 2) is the thing that actually failed (e.g. a
 *    RELEASE cancelled mid-flight by the still-active 250ms timeout — narrow, but
 *    possible), the savepoint may already be gone by the time this catch block runs, and
 *    `ROLLBACK TO SAVEPOINT` against a savepoint that no longer exists raises Postgres
 *    `3B001` (verified against Postgres 18.4). Letting THAT escape uncaught would abort
 *    the whole grading transaction from this method alone — the exact outcome the SAVEPOINT
 *    design exists to avoid. The inner catch logs and swallows instead, so this call always
 *    resolves to `false` rather than rejecting. It cannot make Postgres un-abort a
 *    transaction that a failed `ROLLBACK TO SAVEPOINT` has already put beyond this method's
 *    control — that is a structural limit of the savepoint stack, not something this file
 *    owns a fix for — but it stops this method from being the thing that turns a narrow,
 *    already-bad situation into an unhandled rejection.
 * 4. Never `RESET statement_timeout` — grading runs on a POOLED connection, and `RESET`
 *    would restore the server/role default for the WHOLE connection, silently stripping
 *    a future pool-level `statement_timeout` from every later use of that connection, not
 *    just this transaction.
 *
 * Multiple keys on one question are OR'd in a SINGLE statement (`EXISTS` over every
 * `attempt_question_answer_keys` row for this `attemptQuestionId`) inside that ONE
 * savepoint — never batched across MULTIPLE questions in one statement, which is the
 * exact thing the doc's ruling forbids (one catastrophic regex would then time out every
 * short answer in the attempt, not just one question). A consequence worth stating
 * explicitly: with this single-statement design, an error anywhere in that OR'd
 * expression (one bad key among several good ones) fails the WHOLE question's match, not
 * just that one key — the doc's "an invalid or timed-out regex means that one key does
 * not match" reads, in every worked example and fixture in the spec, as a single-key
 * question, where "that key doesn't match" and "the question doesn't match" are the same
 * outcome. True per-key fault isolation on a MULTI-key question (one bad key, one good key,
 * same question) would need nested savepoints the doc does not describe; this
 * implementation does not attempt it, and that is a deliberate, flagged simplification —
 * see the T6-D task report.
 */
@Injectable()
export class AttemptsShortAnswerMarkingRepository {
  private readonly logger = new Logger(AttemptsShortAnswerMarkingRepository.name);

  /**
   * Matches `textAnswer` against every `attempt_question_answer_keys` row for
   * `attemptQuestionId`, entirely in SQL. Caller MUST have already handled the NULL/empty
   * `text_answer` short-circuit (docs/04-DATA-MODEL.md § 7) — `textAnswer` here is assumed
   * non-empty; see `attempts-marking.service.ts`, the only intended caller.
   */
  async matchShortAnswer(
    executor: DbExecutor,
    attemptQuestionId: string,
    textAnswer: string,
  ): Promise<boolean> {
    await executor.execute(sql`SAVEPOINT attempts_short_answer_match`);
    await executor.execute(sql`SET LOCAL statement_timeout = '250ms'`);

    try {
      const result = await executor.execute<{ matched: boolean }>(sql`
        SELECT EXISTS (
          SELECT 1
          FROM attempt_question_answer_keys
          WHERE attempt_question_id = ${attemptQuestionId}
            AND (
              (match_mode = 'exact' AND lower(kh_unaccent(trim(${textAnswer}))) = answer_norm)
              OR (match_mode = 'contains' AND strpos(lower(kh_unaccent(trim(${textAnswer}))), answer_norm) > 0)
              OR (match_mode = 'regex' AND lower(kh_unaccent(trim(${textAnswer}))) ~ answer_norm)
            )
        ) AS matched
      `);

      await executor.execute(sql`RELEASE SAVEPOINT attempts_short_answer_match`);
      await executor.execute(sql`SET LOCAL statement_timeout TO DEFAULT`);

      return result.rows[0]?.matched ?? false;
    } catch (error) {
      this.logger.error(
        `short-answer match failed for attempt_question ${attemptQuestionId} ` +
          `(pg code ${pgErrorCode(error) ?? 'unknown'}) — scoring no match`,
      );
      try {
        await executor.execute(sql`ROLLBACK TO SAVEPOINT attempts_short_answer_match`);
        await executor.execute(sql`RELEASE SAVEPOINT attempts_short_answer_match`);
      } catch (recoveryError) {
        // The savepoint may already be gone (e.g. the success-path RELEASE above is what
        // actually failed) — see the class-level doc comment for why this must not rethrow.
        this.logger.error(
          `short-answer savepoint recovery failed for attempt_question ${attemptQuestionId} ` +
            `(pg code ${pgErrorCode(recoveryError) ?? 'unknown'})`,
        );
      }
      return false;
    }
  }
}

/**
 * Postgres SQLSTATE only (e.g. `57014` query_canceled, `2201B` invalid_regular_expression)
 * — never `error.message`, which for an invalid-regex error can embed the pattern text
 * itself, i.e. the secret key this file exists to keep out of the log (AGENTS.md hard rule
 * 10). Same `.cause.code` shape `attempts-start.repository.ts`'s `pgError` already
 * established for this pinned `drizzle-orm@0.45.2` + `pg@8.22.0`.
 */
function pgErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  const cause = (error as { cause?: unknown }).cause;
  if (typeof cause !== 'object' || cause === null) {
    return undefined;
  }
  const code = (cause as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}
