import path from 'node:path';

import { eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ErrorCode } from '@knowhub/contracts';

import type { DbExecutor } from '../audit/audit.repository';
import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { attempt_answers, test_attempts } from '../db/schema/attempts.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { AttemptsAnswersRepository } from './attempts-answers.repository';
import { AttemptsAnswersService } from './attempts-answers.service';
import { seedGradingFixture } from './attempts-test-fixtures';
import { AttemptsRepository } from './attempts.repository';

/**
 * T6-E2 review round 3, reviewer 2: `PUT /attempts/{id}/answers/{aqid}` took NO lock on
 * `test_attempts`, so an answer write could interleave with the grading transaction.
 * Reviewer 2 reasoned it from the code and said plainly that no test proved it. This file
 * is that test.
 *
 * Why it is separate from `attempts-answers.integration.test.ts`: that file drives the
 * endpoint over HTTP through a real Nest app, which is the right shape for the request
 * contract (status codes, error envelopes, auth) and the wrong shape for this. What is
 * under test here is a CONCURRENCY property between two service-layer transactions, and it
 * needs a second connection deliberately parked on the row lock — machinery that would be
 * noise in an 850-line endpoint suite and that has nothing to say about HTTP.
 *
 * The rest of `putAnswer`'s behaviour — the ordering of its ownership/status/deadline
 * checks, every validation rule, the upsert-not-append semantics — stays pinned where it
 * already is. Nothing here duplicates it.
 */

async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 5000,
  intervalMs = 10,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() > deadline) {
      throw new Error('waitUntil: condition never became true within the timeout');
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

/**
 * POSITIVE evidence that some backend really is parked on a heavyweight lock with a
 * blocker — not a stopwatch. A merely-slow caller on a loaded machine satisfies "has not
 * finished yet"; it does not satisfy this. Same reasoning, and the same query, as
 * `attempts-grading.service.integration.test.ts`'s own helper. The Testcontainers Postgres
 * is started in this file's own `beforeAll`, so no other suite shares it and no unrelated
 * lock wait can satisfy it.
 */
async function waitForBlockedOnLock(db: DbClient['db']): Promise<void> {
  await waitUntil(async () => {
    const blocked = await db.execute<{ pid: number }>(sql`
      SELECT pid
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND wait_event_type = 'Lock'
        AND cardinality(pg_blocking_pids(pid)) > 0
    `);
    return blocked.rows.length > 0;
  });
}

/**
 * Pauses AFTER the real `lockAttemptForAnswerWrite` query has resolved, via an externally
 * controlled gate — so whichever executor the SERVICE actually passed through is exactly
 * what took the lock, and the pause holds the surrounding `db.transaction()` open for as
 * long as `tx` is really what was used. Modelled on `LockHoldingWriteRepository` in
 * `attempts-grading.service.integration.test.ts`, for the same reason.
 */
class LockHoldingAnswersRepository extends AttemptsAnswersRepository {
  private lockedFlag = false;
  private releaseGate: () => void = () => {};
  private readonly gate = new Promise<void>((resolve) => {
    this.releaseGate = resolve;
  });

  hasAcquiredLock(): boolean {
    return this.lockedFlag;
  }

  release(): void {
    this.releaseGate();
  }

  override async lockAttemptForAnswerWrite(executor: DbExecutor, attemptId: string) {
    const row = await super.lockAttemptForAnswerWrite(executor, attemptId);
    this.lockedFlag = true;
    await this.gate;
    return row;
  }
}

/**
 * T6-G review, found INDEPENDENTLY BY BOTH REVIEWERS: three separate comments on this
 * branch — both `AttemptsRepository` read headers and the service header — claim the
 * validation reads run on the SAME executor as the row lock, and NOTHING pinned it. The
 * required `executor` parameter only proves that *an* executor was passed; the compiler
 * cannot tell `tx` from `this.dbClient.db`, and both call sites have the pool in scope.
 * Both reviewers moved the reads onto `this.dbClient.db` and the whole `src/attempts`
 * suite stayed green. This is the same finding, in the same module, that T6-E2 review
 * round 3 raised on the grading path; the remedy below is that path's, applied here.
 *
 * A ROLLBACK CANNOT PIN A READ — reads leave no rows to survive one. So this asks Postgres
 * what "the same executor" actually MEANS: the same backend process. Each repository
 * records `pg_backend_pid()` AS OBSERVED BY THE EXECUTOR IT WAS HANDED, so the recorded
 * pid is the connection the real query would have run on, not one the test chose.
 *
 * Why the mutation cannot survive it: while `db.transaction()` holds its pooled client,
 * `pool.query` provably cannot hand that same client out, so a read moved off `tx` MUST
 * land on a different backend and its pid differs. If the pool has nothing spare it blocks
 * instead and the test times out — a failure either way, never a false pass. The pool is
 * `new Pool({ connectionString })` with pg's default `max: 10` (backend/src/db/client.ts),
 * which is what makes this deterministic rather than machine-dependent — and is also the
 * production cost of the bug: ten concurrent answer writes, each holding a transaction and
 * each asking the pool for a SECOND connection, wedge the endpoint outright.
 */
function recordBackendPid(record: number[]) {
  return async (executor: DbExecutor): Promise<void> => {
    const result = await executor.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
    const pid = result.rows[0]?.pid;
    if (pid === undefined) {
      throw new Error('recordBackendPid: pg_backend_pid() returned no row');
    }
    record.push(Number(pid));
  };
}

class PidRecordingAnswersRepository extends AttemptsAnswersRepository {
  readonly lockPids: number[] = [];

  override async lockAttemptForAnswerWrite(executor: DbExecutor, attemptId: string) {
    await recordBackendPid(this.lockPids)(executor);
    return super.lockAttemptForAnswerWrite(executor, attemptId);
  }
}

class PidRecordingAttemptsRepository extends AttemptsRepository {
  readonly readPids: number[] = [];

  override async findAttemptQuestionType(
    executor: DbExecutor,
    attemptId: string,
    attemptQuestionId: string,
  ) {
    await recordBackendPid(this.readPids)(executor);
    return super.findAttemptQuestionType(executor, attemptId, attemptQuestionId);
  }

  override async findAttemptQuestionOptionIds(
    executor: DbExecutor,
    attemptId: string,
    attemptQuestionId: string,
  ) {
    await recordBackendPid(this.readPids)(executor);
    return super.findAttemptQuestionOptionIds(executor, attemptId, attemptQuestionId);
  }
}

describe('AttemptsAnswersService.putAnswer — the attempt row lock (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let service: AttemptsAnswersService | undefined;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    client = createDbClient(infra.env.DATABASE_URL);
    await migrate(client.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await seedDatabase(client);

    service = new AttemptsAnswersService(
      client,
      new AttemptsRepository(client),
      new AttemptsAnswersRepository(),
    );
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  function ready(): { db: DbClient['db']; dbClient: DbClient; svc: AttemptsAnswersService } {
    if (!client || !service) {
      throw new Error('fixture not ready — a test ran without checking dockerAvailable first');
    }
    return { db: client.db, dbClient: client, svc: service };
  }

  async function seedUnansweredAttempt(dbClient: DbClient, suffix: string) {
    return seedGradingFixture(dbClient, {
      suffix,
      passScorePercent: '1.00',
      pointsReward: 7,
      questions: [
        {
          type: 'single_choice',
          pointsPossible: 5,
          options: [true, false],
          // No `answer`: this attempt has no `attempt_answers` row yet, so the write under
          // test is a genuine INSERT rather than an update of a row already there.
        },
      ],
    });
  }

  /**
   * Locks the attempt's row on a separate connection, runs `whileHeld` once the caller has
   * confirmed whatever it needs to observe, then COMMITS whatever `mutate` did to the row.
   *
   * `mutate` runs on the SAME transaction that holds the lock, deliberately: a second
   * connection trying to change a row this one has locked would simply block behind it, so
   * the only way to commit a change "while the write waits" is to make it from inside the
   * holder.
   */
  async function holdLockThenCommit(
    dbClient: DbClient,
    attemptId: string,
    whileHeld: () => Promise<void>,
    mutate?: (tx: Parameters<Parameters<DbClient['db']['transaction']>[0]>[0]) => Promise<void>,
  ): Promise<void> {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let acquired = false;
    let heldError: unknown;

    const holder = dbClient.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM test_attempts WHERE id = ${attemptId} FOR UPDATE`);
      acquired = true;
      await gate;
      if (heldError === undefined && mutate) {
        await mutate(tx);
      }
    });

    try {
      await waitUntil(() => acquired);
      await whileHeld();
    } catch (error) {
      heldError = error;
      throw error;
    } finally {
      release();
      await holder;
    }
  }

  /**
   * THE PIN. An answer write that arrives while the attempt's row is locked must WAIT, and
   * must then judge itself against what the lock holder committed — not against the state
   * it saw on the way in.
   *
   * Before this change `putAnswer` read `test_attempts` on the pool with no lock, so it
   * failed here in two independent ways: it never blocked at all (`waitForBlockedOnLock`
   * times out), and it went on to write an `attempt_answers` row into an attempt that had
   * meanwhile been graded and closed — the interleaving that leaves a `score_percent` no
   * longer derived from the answers it summarises.
   */
  it('an answer write blocks on a locked attempt, then rejects with 409 because the attempt was finalised while it waited', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedUnansweredAttempt(dbClient, 'answer-write-blocks');
    const question = fixture.questions[0];
    if (!question) {
      throw new Error('fixture seeded no questions');
    }

    let writeResult: Promise<void> | undefined;

    await holdLockThenCommit(
      dbClient,
      fixture.attemptId,
      async () => {
        writeResult = svc.putAnswer(
          fixture.studentId,
          fixture.attemptId,
          question.attemptQuestionId,
          { selectedOptionIds: [question.optionIds[0]!], textAnswer: null },
        );
        // Swallow the rejection until it is awaited below — without this the rejection can
        // surface as an unhandled promise while the test is still inside the lock window.
        writeResult.catch(() => undefined);

        // It really is parked on the lock, not merely slow.
        await waitForBlockedOnLock(db);
      },
      // The holder finalises the attempt and commits — a grader completing while the answer
      // write waits behind it. `score_percent`/`passed` are set because `test_attempts`
      // carries a `graded_has_score` CHECK: a graded attempt without a score is not a state
      // production can reach, so a test built on one would be pinning a fiction.
      async (tx) => {
        await tx
          .update(test_attempts)
          .set({
            status: 'submitted',
            submittedAt: new Date(),
            gradedAt: new Date(),
            scorePercent: '0.00',
            passed: false,
          })
          .where(eq(test_attempts.id, fixture.attemptId));
      },
    );

    // Woken by the holder's COMMIT (`holdLockThenCommit` commits what `mutate` did — a
    // rollback would leave the attempt `in_progress` and this assertion would fail),
    // `putAnswer` re-reads a `submitted` attempt and answers with the documented code for
    // one (docs/05-API.md § answer-write precedence, row `submitted` -> 409
    // ATTEMPT_NOT_IN_PROGRESS).
    await expect(writeResult).rejects.toMatchObject({
      code: ErrorCode.ATTEMPT_NOT_IN_PROGRESS,
    });

    // And nothing was written. This is the half that actually matters: a graded attempt
    // must not acquire an answer row after the fact.
    const rows = await db
      .select({ id: attempt_answers.id })
      .from(attempt_answers)
      .where(eq(attempt_answers.attemptId, fixture.attemptId));
    expect(rows).toHaveLength(0);
  });

  /**
   * The control. Same lock wait, but the holder changes nothing — so the write must wake
   * and SUCCEED. Without this, a mutation that made `putAnswer` reject unconditionally
   * after any lock wait would satisfy the pin above.
   */
  it('an answer write that waits on the lock and finds the attempt still in progress succeeds', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedUnansweredAttempt(dbClient, 'answer-write-waits-then-writes');
    const question = fixture.questions[0];
    if (!question) {
      throw new Error('fixture seeded no questions');
    }

    let writeResult: Promise<void> | undefined;

    await holdLockThenCommit(dbClient, fixture.attemptId, async () => {
      writeResult = svc.putAnswer(
        fixture.studentId,
        fixture.attemptId,
        question.attemptQuestionId,
        { selectedOptionIds: [question.optionIds[0]!], textAnswer: null },
      );
      writeResult.catch(() => undefined);
      await waitForBlockedOnLock(db);
    });

    await expect(writeResult).resolves.toBeUndefined();

    const rows = await db
      .select({ selectedOptionIds: attempt_answers.selectedOptionIds })
      .from(attempt_answers)
      .where(eq(attempt_answers.attemptId, fixture.attemptId));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.selectedOptionIds).toEqual([question.optionIds[0]]);
  });

  /**
   * Survivor from the first mutation round, and the reason this test exists: moving the
   * lock read from `tx` onto the pool (`this.dbClient.db`) left the two tests above GREEN.
   * They only ever prove the read WAITED — and a `FOR UPDATE` issued on a pooled connection
   * waits just the same. What it does not do is KEEP the lock: it commits and releases the
   * instant the statement returns, which is the "looks like protection and provides none"
   * case both grading repositories warn about in their headers.
   *
   * So this asks Postgres whether the lock is still held while the transaction is mid-flight.
   * The service is paused right after its lock read resolves, and a second connection tries
   * to take the same row with `NOWAIT` — which fails immediately (`55P03`) rather than
   * queueing. Held on `tx`: the probe is refused. Taken on the pool and released: the probe
   * succeeds, and this test fails. No timing, no sleeps — Postgres answers directly.
   */
  it('the attempt row stays locked for the whole write transaction, not just for the read', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient } = ready();

    const fixture = await seedUnansweredAttempt(dbClient, 'lock-held-for-transaction');
    const question = fixture.questions[0];
    if (!question) {
      throw new Error('fixture seeded no questions');
    }

    const holdingRepository = new LockHoldingAnswersRepository();
    const pausingService = new AttemptsAnswersService(
      dbClient,
      new AttemptsRepository(dbClient),
      holdingRepository,
    );

    const writeResult = pausingService.putAnswer(
      fixture.studentId,
      fixture.attemptId,
      question.attemptQuestionId,
      { selectedOptionIds: [question.optionIds[0]!], textAnswer: null },
    );
    writeResult.catch(() => undefined);

    let probeError: unknown;
    try {
      // Wait for the service's OWN lock query to resolve, so the probe cannot race ahead of
      // it ever reaching the lock at all.
      await waitUntil(() => holdingRepository.hasAcquiredLock());

      try {
        await db.execute(
          sql`SELECT id FROM test_attempts WHERE id = ${fixture.attemptId} FOR UPDATE NOWAIT`,
        );
      } catch (error) {
        probeError = error;
      }
    } finally {
      holdingRepository.release();
    }

    // `55P03 lock_not_available` — the row is still locked by the in-flight write. Drizzle
    // wraps the driver error, so the Postgres code is on `cause`, not on the thrown error.
    expect(probeError).toMatchObject({ cause: { code: '55P03' } });

    await expect(writeResult).resolves.toBeUndefined();
  });

  /**
   * The other first-round survivor: moving `new Date()` to before the lock read left every
   * test green. `putAnswer` can sit blocked on `FOR UPDATE` behind a grader for an arbitrary
   * time, so a clock read taken before the wait judges the write by when it ARRIVED rather
   * than when it actually lands — the same defect as the grading service's, and the same
   * hard rule 4 ("the deadline is re-checked on every write" — and answer writes get NO
   * grace, docs/05-API.md § Errors, `ATTEMPT_DEADLINE_PASSED`).
   *
   * The attempt below is inside its deadline when `putAnswer` is called and past it by the
   * time the lock is handed over.
   */
  it('a write that is inside the deadline on arrival but past it when the lock resolves is rejected, and writes nothing', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedUnansweredAttempt(dbClient, 'late-by-lock-wait');
    const question = fixture.questions[0];
    if (!question) {
      throw new Error('fixture seeded no questions');
    }

    // Comfortably in the future when the call below is made. `started_at` moves with it
    // because of the `deadline_after_start` CHECK.
    const deadlineAt = new Date(Date.now() + 400);
    await db
      .update(test_attempts)
      .set({ deadlineAt, startedAt: new Date(deadlineAt.getTime() - 60 * 60 * 1000) })
      .where(eq(test_attempts.id, fixture.attemptId));

    let writeResult: Promise<void> | undefined;

    await holdLockThenCommit(dbClient, fixture.attemptId, async () => {
      writeResult = svc.putAnswer(
        fixture.studentId,
        fixture.attemptId,
        question.attemptQuestionId,
        { selectedOptionIds: [question.optionIds[0]!], textAnswer: null },
      );
      writeResult.catch(() => undefined);
      await waitForBlockedOnLock(db);
      // ...and past by the time the lock is released.
      await waitUntil(() => Date.now() > deadlineAt.getTime());
    });

    await expect(writeResult).rejects.toMatchObject({
      code: ErrorCode.ATTEMPT_DEADLINE_PASSED,
    });

    const rows = await db
      .select({ id: attempt_answers.id })
      .from(attempt_answers)
      .where(eq(attempt_answers.attemptId, fixture.attemptId));
    expect(rows).toHaveLength(0);
  });

  /**
   * See `recordBackendPid` above for why the backend pid is the honest discriminator and
   * why a rollback is not. Both validation reads AND the lock must report the same
   * Postgres backend: a read on a different pooled connection is not protected by the
   * `FOR UPDATE` this transaction took, and it burns a second connection out of ten while
   * the first is still checked out.
   *
   * The fixture is a `single_choice` question answered with ONE option id, deliberately:
   * `findAttemptQuestionOptionIds` only runs when `body.selectedOptionIds.length > 0`, so
   * a `short_answer` fixture would leave that read uncovered while this comment claimed
   * otherwise. Both reads are reached here, which is what the length assertion below
   * fixes in place — without it the pid equality would hold vacuously if a call stopped
   * happening.
   */
  it('runs the question-type and frozen-option reads on the same Postgres backend as the row lock', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { dbClient } = ready();

    const fixture = await seedUnansweredAttempt(dbClient, 'read-executor-pid');
    const question = fixture.questions[0];
    if (!question) {
      throw new Error('fixture seeded no questions');
    }

    const answersRepository = new PidRecordingAnswersRepository();
    const attemptsRepository = new PidRecordingAttemptsRepository(dbClient);
    const pidRecordingService = new AttemptsAnswersService(
      dbClient,
      attemptsRepository,
      answersRepository,
    );

    await expect(
      pidRecordingService.putAnswer(
        fixture.studentId,
        fixture.attemptId,
        question.attemptQuestionId,
        { selectedOptionIds: [question.optionIds[0]!], textAnswer: null },
      ),
    ).resolves.toBeUndefined();

    expect(answersRepository.lockPids).toHaveLength(1);
    expect(attemptsRepository.readPids).toHaveLength(2);

    const lockPid = answersRepository.lockPids[0];
    expect(lockPid).toBeTypeOf('number');
    expect(attemptsRepository.readPids).toEqual([lockPid, lockPid]);
  });
});
