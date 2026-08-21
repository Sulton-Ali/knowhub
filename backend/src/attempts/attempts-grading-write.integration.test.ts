import path from 'node:path';

import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DbExecutor } from '../audit/audit.repository';
import { closeDbClient, createDbClient, type Db, type DbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { questions, tests } from '../db/schema/assessment.schema';
import { attempt_answers, attempt_questions, test_attempts } from '../db/schema/attempts.schema';
import { point_events } from '../db/schema/scoring.schema';
import { categories } from '../db/schema/taxonomy.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import {
  DuplicateAnswerMarkError,
  GradingAwardAmbiguousError,
  GradingAwardAttemptMissingError,
} from './attempts-domain.error';
import { AttemptsGradingWriteRepository } from './attempts-grading-write.repository';
import { insertUser, seedAttemptsFixture, type AttemptsFixture } from './attempts-test-fixtures';

/**
 * T6-E1 — the four grading statements, against real Postgres. Every assertion here is about
 * SQL semantics (integer vs `numeric` division, `numeric(5,2)` rounding, `sum()` over an
 * empty set, `ON CONFLICT`, `FOR UPDATE` ordering), none of which a mock can reproduce.
 *
 * The one exception is the last test, which stubs the executor. It pins a check that NO
 * data state can reach — see there for why that is the honest way to cover it, rather than
 * a live-Postgres test that would only appear to.
 *
 * The centrepiece is the `score_percent` truth table below. docs/04-DATA-MODEL.md § 7 pins
 * six worked values precisely so a regression in that expression fails an assertion instead
 * of needing a prose review — the buggy multiply-first form stores `73.00 / 56.00 / 59.00 /
 * 76.00 / 14.00 / 66.00` for those same six rows, so any of the six catches it.
 */

type SeededAttempt = {
  attemptId: string;
  testId: string;
  attemptQuestionId: string;
};

/**
 * docs/04-DATA-MODEL.md § 7 — "T6-D and T6-E must reproduce these exactly, as a truth table
 * to assert against in tests, not a formula to re-derive". None of the six divides evenly,
 * so every row exercises the rounding the expression depends on.
 */
const SCORE_PERCENT_TRUTH_TABLE = [
  { sum: 17, possible: 23, scorePercent: '73.91' },
  { sum: 17, possible: 30, scorePercent: '56.67' },
  { sum: 59, possible: 99, scorePercent: '59.60' },
  { sum: 13, possible: 17, scorePercent: '76.47' },
  { sum: 1, possible: 7, scorePercent: '14.29' },
  { sum: 2, possible: 3, scorePercent: '66.67' },
] as const;

describe('AttemptsGradingWriteRepository (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let repository: AttemptsGradingWriteRepository | undefined;
  let fixture: AttemptsFixture | undefined;
  let categoryId: string | undefined;
  let studentId: string | undefined;
  let seq = 0;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    client = createDbClient(infra.env.DATABASE_URL);
    await migrate(client.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await seedDatabase(client);

    repository = new AttemptsGradingWriteRepository();
    fixture = await seedAttemptsFixture(client);

    const [category] = await client.db.select({ id: categories.id }).from(categories).limit(1);
    if (!category) {
      throw new Error('seed category missing');
    }
    categoryId = category.id;

    // This file's own student, so its point_events assertions cannot be disturbed by, or
    // disturb, `seedAttemptsFixture`'s attempt.
    studentId = await insertUser(client, 'grading-write-student', 'grading-write@example.com');
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  /** Narrows every `beforeAll`-assigned handle once, so no test repeats the guard clauses. */
  function ready(): {
    db: Db;
    dbClient: DbClient;
    repo: AttemptsGradingWriteRepository;
    fx: AttemptsFixture;
    category: string;
    student: string;
  } {
    if (!client || !repository || !fixture || !categoryId || !studentId) {
      throw new Error('fixture not ready — a test ran without checking dockerAvailable first');
    }
    return {
      db: client.db,
      dbClient: client,
      repo: repository,
      fx: fixture,
      category: categoryId,
      student: studentId,
    };
  }

  /**
   * One fresh test + attempt + frozen question, plus (optionally) one already-recorded
   * answer carrying `pointsAwarded`. `finaliseAttempt` reads only
   * `sum(attempt_answers.points_awarded)` and `test_attempts.points_possible`, so seeding
   * the sum straight onto a single answer row exercises the expression under test without
   * dragging in the marking engine, which is a different task's code.
   *
   * Omitting `pointsAwarded` seeds NO answer row at all — that is the `coalesce` case.
   * Passing `null` seeds an unmarked row, which is what `markAnswers` is given.
   *
   * Omitting `deadlineAt` leaves the column NULL — most cases here are untimed tests, and
   * `lockAttemptForGrading`'s own NULL case relies on that default.
   */
  async function seedGradableAttempt(params: {
    pointsPossible: number;
    pointsAwarded?: number | null;
    passScorePercent?: string;
    pointsReward?: number;
    status?: 'in_progress' | 'submitted';
    deadlineAt?: Date;
  }): Promise<SeededAttempt> {
    const { db, fx, category, student } = ready();
    seq += 1;

    const [testRow] = await db
      .insert(tests)
      .values({
        authorId: fx.teacherId,
        categoryId: category,
        originalLocale: 'uz',
        questionCount: 1,
        passScorePercent: params.passScorePercent ?? '60.00',
        pointsReward: params.pointsReward ?? 10,
      })
      .returning({ id: tests.id });
    if (!testRow) {
      throw new Error('tests insert returned no row');
    }

    const [attempt] = await db
      .insert(test_attempts)
      .values({
        testId: testRow.id,
        userId: student,
        attemptNo: 1,
        status: params.status ?? 'in_progress',
        locale: 'uz',
        pointsPossible: params.pointsPossible,
        ...(params.deadlineAt !== undefined ? { deadlineAt: params.deadlineAt } : {}),
        // `graded_has_score` demands a score for a `submitted` row, so a case that seeds
        // an already-graded attempt must satisfy the constraint on the way in.
        ...(params.status === 'submitted' ? { scorePercent: '0.00', passed: false } : {}),
      })
      .returning({ id: test_attempts.id });
    if (!attempt) {
      throw new Error('test_attempts insert returned no row');
    }

    const [attemptQuestion] = await db
      .insert(attempt_questions)
      .values({
        attemptId: attempt.id,
        questionId: fx.choiceQuestionId,
        sortOrder: 0,
        pointsPossible: params.pointsPossible,
        prompt: `grading-write case ${seq}`,
      })
      .returning({ id: attempt_questions.id });
    if (!attemptQuestion) {
      throw new Error('attempt_questions insert returned no row');
    }

    if (params.pointsAwarded !== undefined) {
      await db.insert(attempt_answers).values({
        attemptId: attempt.id,
        attemptQuestionId: attemptQuestion.id,
        pointsAwarded: params.pointsAwarded,
      });
    }

    return {
      attemptId: attempt.id,
      testId: testRow.id,
      attemptQuestionId: attemptQuestion.id,
    };
  }

  // ——— lockAttemptForGrading ———

  it('lockAttemptForGrading: returns the attempt row, and undefined for an id that does not exist', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, repo, student } = ready();

    const seeded = await seedGradableAttempt({ pointsPossible: 20 });

    const locked = await db.transaction((tx) => repo.lockAttemptForGrading(tx, seeded.attemptId));

    expect(locked).toEqual({
      id: seeded.attemptId,
      userId: student,
      testId: seeded.testId,
      status: 'in_progress',
      pointsPossible: 20,
      deadlineAt: null,
    });

    const missing = await db.transaction((tx) =>
      repo.lockAttemptForGrading(tx, '00000000-0000-0000-0000-000000000000'),
    );
    expect(missing).toBeUndefined();
  });

  it('lockAttemptForGrading: a stored deadline_at comes back as that exact instant, not NULL — the sole input to the late-submit grace check', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, repo } = ready();

    // Fixed and far in the future, so it satisfies `deadline_after_start` (deadline_at must
    // be AFTER started_at, which defaults to now()) regardless of when this suite runs, and
    // so the assertion cannot pass by accident of timing. A non-midnight time of day WITH
    // non-zero milliseconds, deliberately — a round UTC midnight would let a conversion that
    // discards the time of day, or the sub-second precision, walk straight through this pin.
    const deadline = new Date('2030-07-04T23:59:59.437Z');
    const seeded = await seedGradableAttempt({ pointsPossible: 20, deadlineAt: deadline });

    const locked = await db.transaction((tx) => repo.lockAttemptForGrading(tx, seeded.attemptId));

    // BOTH checks matter: `instanceof Date` pins that the repository converts the raw
    // Postgres text itself (a test that only compared instants would pass just as well if
    // `deadlineAt` were still the driver's string — `new Date(theString)` would equal
    // `deadline` too, and this pin would not exist).
    expect(locked?.deadlineAt).toBeInstanceOf(Date);
    expect(locked?.deadlineAt).toEqual(deadline);
  });

  it('lockAttemptForGrading: a second grader BLOCKS on the lock and then reads the winner-committed status, not the stale in_progress it would have re-graded', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, repo } = ready();

    const seeded = await seedGradableAttempt({ pointsPossible: 20, pointsAwarded: 17 });

    let winnerHoldsLock = () => {};
    const lockAcquired = new Promise<void>((resolve) => {
      winnerHoldsLock = resolve;
    });

    // Set BEFORE the winner's COMMIT, so if `FOR UPDATE` failed to order the two, the
    // loser's read would resolve while this is still false — which is the assertion.
    let winnerReachedCommit = false;
    let loserRanBeforeWinnerCommit: boolean | undefined;
    let loserSawStatus: string | undefined;

    const winner = db.transaction(async (tx) => {
      await repo.lockAttemptForGrading(tx, seeded.attemptId);
      winnerHoldsLock();
      await new Promise((resolve) => setTimeout(resolve, 150));
      await repo.finaliseAttempt(tx, {
        attemptId: seeded.attemptId,
        status: 'submitted',
        markSubmitted: true,
      });
      winnerReachedCommit = true;
    });

    const loser = lockAcquired.then(() =>
      db.transaction(async (tx) => {
        const row = await repo.lockAttemptForGrading(tx, seeded.attemptId);
        loserRanBeforeWinnerCommit = !winnerReachedCommit;
        loserSawStatus = row?.status;
      }),
    );

    await Promise.all([winner, loser]);

    expect(loserRanBeforeWinnerCommit).toBe(false);
    expect(loserSawStatus).toBe('submitted');
  });

  // ——— markAnswers ———

  it('markAnswers: writes BOTH marks — is_correct and points_awarded — and inserts nothing for a question the student never reached', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, repo, fx } = ready();

    const seeded = await seedGradableAttempt({ pointsPossible: 6, pointsAwarded: null });

    // A SECOND answered question, so the call carries one isCorrect=true and one
    // isCorrect=false. One row alone would pass against a constant, and against the
    // column not being written at all — both of which review proved this suite missed.
    const [extraQuestion] = await db
      .insert(questions)
      .values({ bankId: fx.bankId, authorId: fx.teacherId, type: 'single_choice', points: 1 })
      .returning({ id: questions.id });
    if (!extraQuestion) {
      throw new Error('questions insert returned no row');
    }
    const [wrongAttemptQuestion] = await db
      .insert(attempt_questions)
      .values({
        attemptId: seeded.attemptId,
        questionId: extraQuestion.id,
        sortOrder: 1,
        pointsPossible: 2,
        prompt: 'answered, but wrong',
      })
      .returning({ id: attempt_questions.id });
    if (!wrongAttemptQuestion) {
      throw new Error('attempt_questions insert returned no row');
    }
    await db.insert(attempt_answers).values({
      attemptId: seeded.attemptId,
      attemptQuestionId: wrongAttemptQuestion.id,
    });

    // A THIRD answered question, partially credited: isCorrect=false WITH points > 0.
    const [partialQuestion] = await db
      .insert(questions)
      .values({ bankId: fx.bankId, authorId: fx.teacherId, type: 'multi_choice', points: 3 })
      .returning({ id: questions.id });
    if (!partialQuestion) {
      throw new Error('questions insert returned no row');
    }
    const [partialAttemptQuestion] = await db
      .insert(attempt_questions)
      .values({
        attemptId: seeded.attemptId,
        questionId: partialQuestion.id,
        sortOrder: 2,
        pointsPossible: 3,
        prompt: 'partially credited',
      })
      .returning({ id: attempt_questions.id });
    if (!partialAttemptQuestion) {
      throw new Error('attempt_questions insert returned no row');
    }
    await db.insert(attempt_answers).values({
      attemptId: seeded.attemptId,
      attemptQuestionId: partialAttemptQuestion.id,
    });

    // A FOURTH frozen question with no answer row — the student never reached it.
    await db.insert(attempt_questions).values({
      attemptId: seeded.attemptId,
      questionId: fx.shortAnswerQuestionId,
      sortOrder: 3,
      pointsPossible: 2,
      prompt: 'never reached',
    });

    const updated = await db.transaction((tx) =>
      repo.markAnswers(tx, seeded.attemptId, [
        { attemptQuestionId: seeded.attemptQuestionId, isCorrect: true, pointsAwarded: 4 },
        { attemptQuestionId: wrongAttemptQuestion.id, isCorrect: false, pointsAwarded: 0 },
        // The partial-credit row, and the reason two rows are not enough: with only true/4
        // and false/0, `is_correct` is perfectly correlated with `points_awarded > 0`, and
        // a mutation deriving one from the other passes. `attempt-marking.ts` documents
        // this pair as legitimate for `multi_choice` — partial marks on a wrong set
        // (docs/04-DATA-MODEL.md § 7). Found by round-2 review as a surviving mutation.
        { attemptQuestionId: partialAttemptQuestion.id, isCorrect: false, pointsAwarded: 2 },
      ]),
    );

    expect(updated).toBe(3);

    const rows = await db
      .select({
        attemptQuestionId: attempt_answers.attemptQuestionId,
        isCorrect: attempt_answers.isCorrect,
        pointsAwarded: attempt_answers.pointsAwarded,
      })
      .from(attempt_answers)
      .where(eq(attempt_answers.attemptId, seeded.attemptId));

    const byQuestion = new Map(rows.map((row) => [row.attemptQuestionId, row]));

    // Still exactly three rows — the unreached question did NOT gain one.
    expect(rows).toHaveLength(3);
    expect(byQuestion.get(seeded.attemptQuestionId)).toEqual({
      attemptQuestionId: seeded.attemptQuestionId,
      isCorrect: true,
      pointsAwarded: 4,
    });
    expect(byQuestion.get(wrongAttemptQuestion.id)).toEqual({
      attemptQuestionId: wrongAttemptQuestion.id,
      isCorrect: false,
      pointsAwarded: 0,
    });
    expect(byQuestion.get(partialAttemptQuestion.id)).toEqual({
      attemptQuestionId: partialAttemptQuestion.id,
      isCorrect: false,
      pointsAwarded: 2,
    });
  });

  it('markAnswers: rejects the same attempt_question twice in one call rather than letting row order pick the mark', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, repo } = ready();

    const seeded = await seedGradableAttempt({ pointsPossible: 5, pointsAwarded: null });

    // Postgres does NOT reject this: UPDATE … FROM (VALUES …) with a repeated key applies
    // one row arbitrarily and still reports a count of 1, so the caller would see 1 < 2 and
    // diagnose a vanished row.
    await expect(
      db.transaction((tx) =>
        repo.markAnswers(tx, seeded.attemptId, [
          { attemptQuestionId: seeded.attemptQuestionId, isCorrect: true, pointsAwarded: 5 },
          { attemptQuestionId: seeded.attemptQuestionId, isCorrect: false, pointsAwarded: 0 },
        ]),
      ),
    ).rejects.toBeInstanceOf(DuplicateAnswerMarkError);

    // Nothing was written — the check runs before the statement is built.
    const [row] = await db
      .select({
        isCorrect: attempt_answers.isCorrect,
        pointsAwarded: attempt_answers.pointsAwarded,
      })
      .from(attempt_answers)
      .where(eq(attempt_answers.attemptQuestionId, seeded.attemptQuestionId));
    expect(row).toEqual({ isCorrect: null, pointsAwarded: null });
  });

  it('markAnswers: updates nothing when the attempt id does not own the attempt question — one attempt can never mark another attempt answers', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, repo } = ready();

    const victim = await seedGradableAttempt({ pointsPossible: 5, pointsAwarded: null });
    const other = await seedGradableAttempt({ pointsPossible: 5, pointsAwarded: null });

    const updated = await db.transaction((tx) =>
      // `other`'s attempt id paired with `victim`'s attempt_question id.
      repo.markAnswers(tx, other.attemptId, [
        { attemptQuestionId: victim.attemptQuestionId, isCorrect: true, pointsAwarded: 5 },
      ]),
    );

    expect(updated).toBe(0);

    const [victimAnswer] = await db
      .select({ pointsAwarded: attempt_answers.pointsAwarded })
      .from(attempt_answers)
      .where(eq(attempt_answers.attemptQuestionId, victim.attemptQuestionId));
    expect(victimAnswer?.pointsAwarded).toBeNull();
  });

  it('markAnswers: an empty list issues no statement and reports zero rows', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, repo } = ready();

    const seeded = await seedGradableAttempt({ pointsPossible: 3, pointsAwarded: null });
    const updated = await db.transaction((tx) => repo.markAnswers(tx, seeded.attemptId, []));
    expect(updated).toBe(0);
  });

  // ——— finaliseAttempt ———

  for (const row of SCORE_PERCENT_TRUTH_TABLE) {
    it(`finaliseAttempt: score_percent for sum=${row.sum} / points_possible=${row.possible} is ${row.scorePercent}`, async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }
      const { db, repo } = ready();

      const seeded = await seedGradableAttempt({
        pointsPossible: row.possible,
        pointsAwarded: row.sum,
      });

      const finalised = await db.transaction((tx) =>
        repo.finaliseAttempt(tx, {
          attemptId: seeded.attemptId,
          status: 'submitted',
          markSubmitted: true,
        }),
      );

      expect(finalised?.scorePercent).toBe(row.scorePercent);
      expect(finalised?.pointsAwarded).toBe(row.sum);

      // The returned value must be the STORED one, not a second computation that happens
      // to agree — read the column back and require the same string.
      const [stored] = await db
        .select({ scorePercent: test_attempts.scorePercent })
        .from(test_attempts)
        .where(eq(test_attempts.id, seeded.attemptId));
      expect(stored?.scorePercent).toBe(row.scorePercent);
    });
  }

  it('finaliseAttempt: an attempt with zero attempt_answers rows scores 0.00 and still grades — coalesce, not NULL', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, repo } = ready();

    // No `pointsAwarded` key at all — the helper seeds no answer row.
    const seeded = await seedGradableAttempt({ pointsPossible: 20 });

    const finalised = await db.transaction((tx) =>
      repo.finaliseAttempt(tx, {
        attemptId: seeded.attemptId,
        status: 'expired',
        markSubmitted: false,
      }),
    );

    expect(finalised).toEqual({
      status: 'expired',
      pointsAwarded: 0,
      scorePercent: '0.00',
      passed: false,
    });
  });

  it('finaliseAttempt: 17/30 rounds UP to 56.67 and PASSES a 56.67 threshold the unrounded value never reached', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, repo } = ready();

    const seeded = await seedGradableAttempt({
      pointsPossible: 30,
      pointsAwarded: 17,
      passScorePercent: '56.67',
    });

    const finalised = await db.transaction((tx) =>
      repo.finaliseAttempt(tx, {
        attemptId: seeded.attemptId,
        status: 'submitted',
        markSubmitted: true,
      }),
    );

    // True value is 56.6666…, below the threshold. The stored, rounded value is not.
    expect(finalised?.scorePercent).toBe('56.67');
    expect(finalised?.passed).toBe(true);
  });

  it('finaliseAttempt: 13/17 stays at 76.47 and FAILS a 76.48 threshold', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, repo } = ready();

    const seeded = await seedGradableAttempt({
      pointsPossible: 17,
      pointsAwarded: 13,
      passScorePercent: '76.48',
    });

    const finalised = await db.transaction((tx) =>
      repo.finaliseAttempt(tx, {
        attemptId: seeded.attemptId,
        status: 'submitted',
        markSubmitted: true,
      }),
    );

    expect(finalised?.scorePercent).toBe('76.47');
    expect(finalised?.passed).toBe(false);
  });

  it('finaliseAttempt: an exact tie passes — the comparison is >=, not >', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, repo } = ready();

    const seeded = await seedGradableAttempt({
      pointsPossible: 20,
      pointsAwarded: 12,
      passScorePercent: '60.00',
    });

    const finalised = await db.transaction((tx) =>
      repo.finaliseAttempt(tx, {
        attemptId: seeded.attemptId,
        status: 'submitted',
        markSubmitted: true,
      }),
    );

    expect(finalised?.scorePercent).toBe('60.00');
    expect(finalised?.passed).toBe(true);
  });

  it('finaliseAttempt: returns undefined and changes nothing when the attempt is no longer in_progress', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, repo } = ready();

    const seeded = await seedGradableAttempt({
      pointsPossible: 20,
      pointsAwarded: 17,
      status: 'submitted',
    });

    const finalised = await db.transaction((tx) =>
      repo.finaliseAttempt(tx, {
        attemptId: seeded.attemptId,
        status: 'submitted',
        markSubmitted: true,
      }),
    );

    expect(finalised).toBeUndefined();

    // The seeded 0.00 survives — an already-graded score is never recomputed.
    const [stored] = await db
      .select({
        scorePercent: test_attempts.scorePercent,
        gradedAt: test_attempts.gradedAt,
      })
      .from(test_attempts)
      .where(eq(test_attempts.id, seeded.attemptId));
    expect(stored?.scorePercent).toBe('0.00');
    expect(stored?.gradedAt).toBeNull();
  });

  it('finaliseAttempt: markSubmitted=false stamps graded_at but leaves submitted_at NULL — the sweep grades attempts nobody submitted', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, repo } = ready();

    const seeded = await seedGradableAttempt({ pointsPossible: 10, pointsAwarded: 5 });

    await db.transaction((tx) =>
      repo.finaliseAttempt(tx, {
        attemptId: seeded.attemptId,
        status: 'expired',
        markSubmitted: false,
      }),
    );

    const [stored] = await db
      .select({ submittedAt: test_attempts.submittedAt, gradedAt: test_attempts.gradedAt })
      .from(test_attempts)
      .where(eq(test_attempts.id, seeded.attemptId));
    expect(stored?.submittedAt).toBeNull();
    expect(stored?.gradedAt).toBeInstanceOf(Date);
  });

  it('finaliseAttempt: markSubmitted=true stamps submitted_at', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, repo } = ready();

    const seeded = await seedGradableAttempt({ pointsPossible: 10, pointsAwarded: 5 });

    await db.transaction((tx) =>
      repo.finaliseAttempt(tx, {
        attemptId: seeded.attemptId,
        status: 'submitted',
        markSubmitted: true,
      }),
    );

    const [stored] = await db
      .select({ submittedAt: test_attempts.submittedAt })
      .from(test_attempts)
      .where(eq(test_attempts.id, seeded.attemptId));
    expect(stored?.submittedAt).toBeInstanceOf(Date);
  });

  it('finaliseAttempt: an already-set submitted_at is never overwritten', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, repo } = ready();

    const seeded = await seedGradableAttempt({ pointsPossible: 10, pointsAwarded: 5 });

    // Seeded directly, bypassing the normal write path: the status guard means
    // finaliseAttempt only ever succeeds once per attempt, so this state cannot be reached
    // by calling it twice. Without seeding it, `coalesce(ta.submitted_at, now())` could be
    // replaced by a bare `now()` with the whole suite still green — a round-2 reviewer
    // found exactly that mutation surviving.
    const earlier = new Date('2026-08-20T10:00:00.000Z');
    await db
      .update(test_attempts)
      .set({ submittedAt: earlier })
      .where(eq(test_attempts.id, seeded.attemptId));

    await db.transaction((tx) =>
      repo.finaliseAttempt(tx, {
        attemptId: seeded.attemptId,
        status: 'submitted',
        markSubmitted: true,
      }),
    );

    const [stored] = await db
      .select({ submittedAt: test_attempts.submittedAt })
      .from(test_attempts)
      .where(eq(test_attempts.id, seeded.attemptId));
    expect(stored?.submittedAt).toEqual(earlier);
  });

  it('finaliseAttempt: a LATE submit grades into expired and still stamps submitted_at', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, repo } = ready();

    // The one combination the docs single out: docs/05-API.md submit-precedence row 4 and
    // docs/04-DATA-MODEL.md § 7 both turn on `expired` WITH markSubmitted — "a late submit
    // is still a submit". The parameter is orthogonal to status in the SQL, so this pins
    // the documented case rather than a suspected bug.
    const seeded = await seedGradableAttempt({ pointsPossible: 10, pointsAwarded: 9 });

    const finalised = await db.transaction((tx) =>
      repo.finaliseAttempt(tx, {
        attemptId: seeded.attemptId,
        status: 'expired',
        markSubmitted: true,
      }),
    );

    expect(finalised?.status).toBe('expired');
    expect(finalised?.scorePercent).toBe('90.00');

    const [stored] = await db
      .select({ submittedAt: test_attempts.submittedAt, gradedAt: test_attempts.gradedAt })
      .from(test_attempts)
      .where(eq(test_attempts.id, seeded.attemptId));
    expect(stored?.submittedAt).toBeInstanceOf(Date);
    expect(stored?.gradedAt).toBeInstanceOf(Date);
  });

  // ——— awardPoints ———

  it('awardPoints: writes one ledger row keyed on the ATTEMPT id, with tests.points_reward and a NULL reason', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, repo, student } = ready();

    const seeded = await seedGradableAttempt({
      pointsPossible: 20,
      pointsAwarded: 17,
      pointsReward: 25,
    });

    const award = await db.transaction((tx) => repo.awardPoints(tx, seeded.attemptId));

    expect(award).toEqual({ points: 25, inserted: true });

    const ledger = await db
      .select({
        userId: point_events.userId,
        sourceType: point_events.sourceType,
        sourceId: point_events.sourceId,
        points: point_events.points,
        reason: point_events.reason,
      })
      .from(point_events)
      .where(eq(point_events.sourceId, seeded.attemptId));

    expect(ledger).toEqual([
      {
        userId: student,
        sourceType: 'test_attempt',
        // The ATTEMPT id, never the test id — that is what makes a retake earn again.
        sourceId: seeded.attemptId,
        points: 25,
        reason: null,
      },
    ]);
    expect(seeded.attemptId).not.toBe(seeded.testId);
  });

  it('awardPoints: a replay awards nothing more, reports inserted=false, and still returns the points the student holds', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, repo } = ready();

    const seeded = await seedGradableAttempt({
      pointsPossible: 20,
      pointsAwarded: 17,
      pointsReward: 30,
    });

    const first = await db.transaction((tx) => repo.awardPoints(tx, seeded.attemptId));
    const second = await db.transaction((tx) => repo.awardPoints(tx, seeded.attemptId));

    expect(first).toEqual({ points: 30, inserted: true });
    expect(second).toEqual({ points: 30, inserted: false });

    const ledger = await db
      .select({ id: point_events.id })
      .from(point_events)
      .where(eq(point_events.sourceId, seeded.attemptId));
    expect(ledger).toHaveLength(1);
  });

  it('awardPoints: a replay inside ONE transaction does not poison it — ON CONFLICT, not a caught 23505', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, repo } = ready();

    const seeded = await seedGradableAttempt({
      pointsPossible: 20,
      pointsAwarded: 17,
      pointsReward: 12,
    });

    // A plain INSERT would raise 23505 on the second call and abort the transaction, so
    // the finaliseAttempt after it would fail with 25P02 instead of returning a score.
    const finalised = await db.transaction(async (tx) => {
      await repo.awardPoints(tx, seeded.attemptId);
      await repo.awardPoints(tx, seeded.attemptId);
      return repo.finaliseAttempt(tx, {
        attemptId: seeded.attemptId,
        status: 'submitted',
        markSubmitted: true,
      });
    });

    expect(finalised?.scorePercent).toBe('85.00');

    const ledger = await db
      .select({ id: point_events.id })
      .from(point_events)
      .where(eq(point_events.sourceId, seeded.attemptId));
    expect(ledger).toHaveLength(1);
  });

  it('awardPoints: the conflict read-back ignores decoy ledger rows sharing the source_id', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, repo, student } = ready();

    const seeded = await seedGradableAttempt({
      pointsPossible: 20,
      pointsAwarded: 17,
      pointsReward: 41,
    });

    // Both decoys are legal: idempotent_award is UNIQUE (user_id, source_type, source_id),
    // so a different user or a different source_type may reuse this source_id. Dropping
    // either read-back predicate makes BOTH the decoy and the real award qualify, which the
    // method rejects outright — the assertion does not depend on which one a scan reaches
    // first. An earlier version of this test DID depend on that, and a mutation survived it:
    // the planner used point_events_user rather than a seq scan, so the real award came back
    // first and the missing filter went unnoticed.
    const otherStudent = await insertUser(
      dbClient,
      `grading-write-decoy-${seq}`,
      `grading-write-decoy-${seq}@example.com`,
    );
    await db.insert(point_events).values({
      userId: otherStudent,
      sourceType: 'test_attempt',
      sourceId: seeded.attemptId,
      points: 999,
    });
    await db.insert(point_events).values({
      userId: student,
      sourceType: 'badge',
      sourceId: seeded.attemptId,
      points: 777,
    });

    const first = await db.transaction((tx) => repo.awardPoints(tx, seeded.attemptId));
    const replay = await db.transaction((tx) => repo.awardPoints(tx, seeded.attemptId));

    expect(first).toEqual({ points: 41, inserted: true });
    expect(replay).toEqual({ points: 41, inserted: false });
  });

  it('awardPoints: refuses to return an arbitrary award if the read-back ever matches two rows', async () => {
    // NO Docker guard and no database, deliberately: this check is unreachable through the
    // real query, so a live test cannot exercise it. The read-back pins user_id, source_type
    // and source_id — exactly the three columns `idempotent_award` is UNIQUE over — so at
    // most one row can ever qualify. That is the point of the check: it fires only when a
    // FILTER HAS BEEN LOST, which is a code regression, not a data state.
    //
    // Round-2 review flagged that deleting the check left the suite green. It cannot be
    // pinned by seeding rows (the constraint forbids the second one) or by mutating a
    // predicate (that proves the predicate, not the check), so the executor is stubbed to
    // return the state a lost filter would produce. Anything else here would be a test that
    // looks like a pin and is not — the exact mistake this branch already made once, with a
    // decoy test that depended on scan order.
    const repo = new AttemptsGradingWriteRepository();
    let call = 0;
    const stubExecutor = {
      execute: () => {
        call += 1;
        // 1: the INSERT … ON CONFLICT DO NOTHING RETURNING — no row, so this was a replay.
        // 2: the read-back, returning the two rows only a lost filter could produce.
        return Promise.resolve({ rows: call === 1 ? [] : [{ points: 10 }, { points: 999 }] });
      },
    } as unknown as DbExecutor;

    await expect(
      repo.awardPoints(stubExecutor, '00000000-0000-0000-0000-000000000001'),
    ).rejects.toBeInstanceOf(GradingAwardAmbiguousError);
    expect(call).toBe(2);
  });

  it('awardPoints: throws for an attempt that does not exist rather than silently reporting zero points', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, repo } = ready();

    // Matching the class, not the message — rewording the message must not be able to
    // turn this into an assertion that passes for the wrong reason.
    await expect(
      db.transaction((tx) => repo.awardPoints(tx, '00000000-0000-0000-0000-000000000000')),
    ).rejects.toBeInstanceOf(GradingAwardAttemptMissingError);
  });
});
