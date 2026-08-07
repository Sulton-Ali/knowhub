import fs from 'node:fs';
import path from 'node:path';

import { and, asc, eq, inArray } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDbClient, createDbClient, type DbClient } from '../client';
import { seedDatabase } from '../seed';
import { auth_user } from './auth.schema';
import {
  attempt_question_answer_keys,
  attempt_question_options,
  attempt_questions,
  point_events,
  test_attempts,
} from './index';
import {
  question_banks,
  question_option_translations,
  question_options,
  questions,
  short_answer_keys,
  test_translations,
} from './assessment.schema';
import { categories } from './taxonomy.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../../testing/infra-containers';

const SEED_DEMO_TEST_SLUG = 'seed-demo-matematika-test';
const MIGRATIONS_FOLDER = path.join(__dirname, '../../../drizzle');
const MIGRATION_SQL_PATH = path.join(MIGRATIONS_FOLDER, '0009_equal_harrier.sql');

function pgErrorOf(caught: unknown): { code?: string; constraint?: string } | undefined {
  return (caught as { cause?: { code?: string; constraint?: string } } | undefined)?.cause;
}

/**
 * The name drizzle-kit generated for `UNIQUE (test_id, user_id, attempt_no)` — read out of
 * the committed migration rather than hand-typed, so this test fails loudly if the
 * generated name ever drifts instead of silently asserting the wrong string.
 */
function readAttemptNoUniqueConstraintName(): string {
  const sql = fs.readFileSync(MIGRATION_SQL_PATH, 'utf8');
  const match = /CONSTRAINT "([^"]+)" UNIQUE\("test_id","user_id","attempt_no"\)/.exec(sql);
  if (!match?.[1]) {
    throw new Error(
      `could not find the test_attempts (test_id, user_id, attempt_no) unique constraint name in ${MIGRATION_SQL_PATH}`,
    );
  }
  return match[1];
}

/**
 * See docs/04-DATA-MODEL.md § 7 — Attempts, § 8 — point_events.
 *
 * `one_active_attempt_per_test` is a partial unique index doing concurrency control that
 * a service-layer check cannot do safely. But it is not the only unique constraint a
 * concurrent attempt-creation race can hit: `test_attempts` also has a table-wide
 * `UNIQUE (test_id, user_id, attempt_no)`. A real service computing `attempt_no = MAX + 1`
 * at READ COMMITTED can hand two concurrent transactions the *same* number, in which case
 * Postgres reports the table-wide unique (lower OID, created by `CREATE TABLE`), not the
 * partial index created afterwards — and the same table-wide unique is also what fires,
 * on its own, when a stale `MAX` collides with an attempt that is no longer `in_progress`.
 * Three tests below cover the three distinct shapes so a `23505` handler in `attempts`
 * (T4) does not map a retryable attempt_no collision onto `409 ATTEMPT_ALREADY_ACTIVE`.
 *
 * `idempotent_award` on `point_events` is `UNIQUE NULLS NOT DISTINCT`; plain UNIQUE would
 * let two NULL `source_id` rows for the same (user_id, source_type) through, which defeats
 * idempotent manual grants.
 */
describe('attempts and point_events (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let testId: string;
  let userId: string;
  let raceUserId: string;
  let staleUserId: string;
  let attemptNoUniqueConstraintName: string;

  async function insertTestStudent(id: string, email: string): Promise<string> {
    if (!client) {
      throw new Error('client not initialised');
    }
    const [user] = await client.db
      .insert(auth_user)
      .values({ id, name: id, email })
      .returning({ id: auth_user.id });
    if (!user) {
      throw new Error(`failed to insert test auth_user ${id}`);
    }
    return user.id;
  }

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    attemptNoUniqueConstraintName = readAttemptNoUniqueConstraintName();

    infra = await startInfraTestContainers();
    client = createDbClient(infra.env.DATABASE_URL);
    await migrate(client.db, { migrationsFolder: MIGRATIONS_FOLDER });
    await seedDatabase(client);

    const [test] = await client.db
      .select({ testId: test_translations.testId })
      .from(test_translations)
      .where(eq(test_translations.slug, SEED_DEMO_TEST_SLUG))
      .limit(1);
    if (!test) {
      throw new Error('seed demo test missing');
    }
    testId = test.testId;

    userId = await insertTestStudent('attempts-test-student', 'attempts-test-student@example.com');
    raceUserId = await insertTestStudent(
      'attempts-test-student-race',
      'attempts-test-student-race@example.com',
    );
    staleUserId = await insertTestStudent(
      'attempts-test-student-stale',
      'attempts-test-student-stale@example.com',
    );
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  it('partial index alone blocks a second in_progress attempt when attempt_no differs', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    // attempt_no differs (1 vs 2), so the table-wide UNIQUE(test_id, user_id, attempt_no)
    // cannot fire here — this isolates one_active_attempt_per_test on its own.
    const results = await Promise.allSettled([
      client.db
        .insert(test_attempts)
        .values({
          testId,
          userId,
          attemptNo: 1,
          status: 'in_progress',
          locale: 'uz',
          pointsPossible: 10,
        })
        .returning({ id: test_attempts.id }),
      client.db
        .insert(test_attempts)
        .values({
          testId,
          userId,
          attemptNo: 2,
          status: 'in_progress',
          locale: 'uz',
          pointsPossible: 10,
        })
        .returning({ id: test_attempts.id }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const pgError = pgErrorOf((rejected[0] as PromiseRejectedResult).reason);
    expect(pgError?.code).toBe('23505');
    expect(pgError?.constraint).toBe('one_active_attempt_per_test');

    const rows = await client.db
      .select({ id: test_attempts.id })
      .from(test_attempts)
      .where(eq(test_attempts.userId, userId));
    expect(rows).toHaveLength(1);
  });

  it('production race: same attempt_no from concurrent inserts violates the attempt_no unique, not the partial index', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    // This is the shape a service computing `attempt_no = MAX + 1` at READ COMMITTED
    // actually produces under concurrency: both transactions compute the same next
    // attempt_no. Both the table-wide UNIQUE(test_id, user_id, attempt_no) and the
    // partial one_active_attempt_per_test index have a matching row here — Postgres
    // reports the table-wide unique because it has the lower OID (created first, by
    // CREATE TABLE, before the partial index).
    const results = await Promise.allSettled([
      client.db
        .insert(test_attempts)
        .values({
          testId,
          userId: raceUserId,
          attemptNo: 1,
          status: 'in_progress',
          locale: 'uz',
          pointsPossible: 10,
        })
        .returning({ id: test_attempts.id }),
      client.db
        .insert(test_attempts)
        .values({
          testId,
          userId: raceUserId,
          attemptNo: 1,
          status: 'in_progress',
          locale: 'uz',
          pointsPossible: 10,
        })
        .returning({ id: test_attempts.id }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const pgError = pgErrorOf((rejected[0] as PromiseRejectedResult).reason);
    expect(pgError?.code).toBe('23505');
    expect(pgError?.constraint).toBe(attemptNoUniqueConstraintName);
    expect(pgError?.constraint).not.toBe('one_active_attempt_per_test');
  });

  it('stale MAX: reusing attempt_no after the prior attempt is no longer in_progress violates the attempt_no unique, not the partial index', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const [priorAttempt] = await client.db
      .insert(test_attempts)
      .values({
        testId,
        userId: staleUserId,
        attemptNo: 1,
        status: 'submitted',
        locale: 'uz',
        pointsPossible: 10,
        scorePercent: '100.00',
        passed: true,
      })
      .returning({ id: test_attempts.id });
    expect(priorAttempt).toBeDefined();

    // The prior attempt is 'submitted', so the partial index (WHERE status = 'in_progress')
    // has no row for this (test_id, user_id) and does not apply at all. A caller that
    // recomputed `attempt_no = MAX + 1` from a stale read and reused attempt_no 1 anyway
    // hits ONLY the table-wide unique. This is a transient condition — the caller should
    // retry with a fresh MAX, not treat it as "you already have an attempt open". T4 must
    // not map this 23505 onto 409 ATTEMPT_ALREADY_ACTIVE.
    let caught: unknown;
    try {
      await client.db.insert(test_attempts).values({
        testId,
        userId: staleUserId,
        attemptNo: 1,
        status: 'in_progress',
        locale: 'uz',
        pointsPossible: 10,
      });
    } catch (error) {
      caught = error;
    }

    const pgError = pgErrorOf(caught);
    expect(pgError?.code).toBe('23505');
    expect(pgError?.constraint).toBe(attemptNoUniqueConstraintName);
    expect(pgError?.constraint).not.toBe('one_active_attempt_per_test');
  });

  it('rejects a duplicate (user_id, source_type, source_id) point_events award', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const [attempt] = await client.db
      .select({ id: test_attempts.id })
      .from(test_attempts)
      .where(eq(test_attempts.userId, userId))
      .limit(1);
    if (!attempt) {
      throw new Error('setup attempt missing');
    }

    const [first] = await client.db
      .insert(point_events)
      .values({ userId, sourceType: 'test_attempt', sourceId: attempt.id, points: 10 })
      .returning({ id: point_events.id });
    expect(first).toBeDefined();

    let caught: unknown;
    try {
      await client.db
        .insert(point_events)
        .values({ userId, sourceType: 'test_attempt', sourceId: attempt.id, points: 10 });
    } catch (error) {
      caught = error;
    }

    const pgError = pgErrorOf(caught);
    expect(pgError?.code).toBe('23505');
    expect(pgError?.constraint).toBe('idempotent_award');
  });

  it('rejects a second NULL source_id award for the same (user_id, source_type) — NULLS NOT DISTINCT', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const [first] = await client.db
      .insert(point_events)
      .values({ userId, sourceType: 'manual_grant', sourceId: null, points: 5 })
      .returning({ id: point_events.id });
    expect(first).toBeDefined();

    let caught: unknown;
    try {
      await client.db
        .insert(point_events)
        .values({ userId, sourceType: 'manual_grant', sourceId: null, points: 5 });
    } catch (error) {
      caught = error;
    }

    const pgError = pgErrorOf(caught);
    expect(pgError?.code).toBe('23505');
    expect(pgError?.constraint).toBe('idempotent_award');

    const rows = await client.db
      .select({ id: point_events.id })
      .from(point_events)
      .where(and(eq(point_events.userId, userId), eq(point_events.sourceType, 'manual_grant')));
    expect(rows).toHaveLength(1);
  });

  /**
   * See docs/04-DATA-MODEL.md § 7 — `attempt_question_options`, `attempt_question_answer_keys`.
   *
   * `replaceQuestionOptions` and `replaceShortAnswerKeys` (assessment.repository.ts) both
   * DELETE every row for the question and reinsert fresh ones, each with a brand new
   * `gen_random_uuid()`. Before this table existed, the only record of "what the student
   * was shown" was `attempt_questions.option_order` — a bare permutation of
   * `question_options.id` — which a teacher's edit silently invalidates mid-attempt. These
   * tests reproduce that delete-and-reinsert exactly and prove the frozen snapshot is
   * immune to it, while the old option_order-based reconstruction is not.
   */
  describe('attempt_question_options and attempt_question_answer_keys — frozen snapshot (T13)', () => {
    let questionId: string;
    let correctOptionId: string;
    let wrongOptionId: string;
    let attemptQuestionId: string;
    let shortAnswerQuestionId: string;
    let shortAnswerAttemptQuestionId: string;

    beforeAll(async () => {
      if (!dockerAvailable || !client) {
        return;
      }

      const [category] = await client.db.select({ id: categories.id }).from(categories).limit(1);
      if (!category) {
        throw new Error('seed category missing');
      }

      const teacherId = await insertTestStudent(
        'attempts-test-teacher-snapshot',
        'attempts-test-teacher-snapshot@example.com',
      );
      const snapshotUserId = await insertTestStudent(
        'attempts-test-student-snapshot',
        'attempts-test-student-snapshot@example.com',
      );

      const [bank] = await client.db
        .insert(question_banks)
        .values({ ownerId: teacherId, categoryId: category.id, name: 'T13 snapshot bank' })
        .returning({ id: question_banks.id });
      if (!bank) {
        throw new Error('question_banks insert returned no row');
      }

      const [question] = await client.db
        .insert(questions)
        .values({ bankId: bank.id, authorId: teacherId, type: 'single_choice', points: 1 })
        .returning({ id: questions.id });
      if (!question) {
        throw new Error('questions insert returned no row');
      }
      questionId = question.id;

      const [correctOption] = await client.db
        .insert(question_options)
        .values({ questionId, sortOrder: 0, isCorrect: true })
        .returning({ id: question_options.id });
      const [wrongOption] = await client.db
        .insert(question_options)
        .values({ questionId, sortOrder: 1, isCorrect: false })
        .returning({ id: question_options.id });
      if (!correctOption || !wrongOption) {
        throw new Error('question_options insert returned no row');
      }
      correctOptionId = correctOption.id;
      wrongOptionId = wrongOption.id;

      await client.db.insert(question_option_translations).values([
        { optionId: correctOptionId, locale: 'uz', text: 'Original correct' },
        { optionId: wrongOptionId, locale: 'uz', text: 'Original wrong' },
      ]);

      const [shortAnswerQuestion] = await client.db
        .insert(questions)
        .values({ bankId: bank.id, authorId: teacherId, type: 'short_answer', points: 1 })
        .returning({ id: questions.id });
      if (!shortAnswerQuestion) {
        throw new Error('short-answer questions insert returned no row');
      }
      shortAnswerQuestionId = shortAnswerQuestion.id;

      await client.db.insert(short_answer_keys).values({
        questionId: shortAnswerQuestionId,
        matchMode: 'exact',
        answerNorm: 'original answer',
        answerText: 'Original Answer',
      });

      const [attempt] = await client.db
        .insert(test_attempts)
        .values({
          testId,
          userId: snapshotUserId,
          attemptNo: 1,
          status: 'in_progress',
          locale: 'uz',
          pointsPossible: 2,
        })
        .returning({ id: test_attempts.id });
      if (!attempt) {
        throw new Error('test_attempts insert returned no row');
      }

      const [attemptQuestion] = await client.db
        .insert(attempt_questions)
        .values({
          attemptId: attempt.id,
          questionId,
          sortOrder: 0,
          pointsPossible: 1,
          prompt: 'Original prompt',
          optionOrder: [correctOptionId, wrongOptionId],
        })
        .returning({ id: attempt_questions.id });
      const [shortAnswerAttemptQuestion] = await client.db
        .insert(attempt_questions)
        .values({
          attemptId: attempt.id,
          questionId: shortAnswerQuestionId,
          sortOrder: 1,
          pointsPossible: 1,
          prompt: 'Short answer prompt',
        })
        .returning({ id: attempt_questions.id });
      if (!attemptQuestion || !shortAnswerAttemptQuestion) {
        throw new Error('attempt_questions insert returned no row');
      }
      attemptQuestionId = attemptQuestion.id;
      shortAnswerAttemptQuestionId = shortAnswerAttemptQuestion.id;

      await client.db.insert(attempt_question_options).values([
        {
          attemptQuestionId,
          optionId: correctOptionId,
          sortOrder: 0,
          text: 'Original correct',
          isCorrect: true,
        },
        {
          attemptQuestionId,
          optionId: wrongOptionId,
          sortOrder: 1,
          text: 'Original wrong',
          isCorrect: false,
        },
      ]);

      await client.db.insert(attempt_question_answer_keys).values({
        attemptQuestionId: shortAnswerAttemptQuestionId,
        matchMode: 'exact',
        answerNorm: 'original answer',
        answerText: 'Original Answer',
      });
    }, 60_000);

    it('THE POINT: survives a replaceQuestionOptions-style delete-and-reinsert — the old option_order join breaks, the frozen snapshot does not', async (context) => {
      if (!dockerAvailable || !client) {
        context.skip();
        return;
      }

      // Reproduce exactly what assessment.repository.ts replaceQuestionOptions does: delete
      // every option row for the question, then reinsert fresh ones with brand new ids and
      // different text — a teacher fixing a typo mid-attempt.
      await client.db.delete(question_options).where(eq(question_options.questionId, questionId));
      const [newCorrect] = await client.db
        .insert(question_options)
        .values({ questionId, sortOrder: 0, isCorrect: true })
        .returning({ id: question_options.id });
      const [newWrong] = await client.db
        .insert(question_options)
        .values({ questionId, sortOrder: 1, isCorrect: false })
        .returning({ id: question_options.id });
      if (!newCorrect || !newWrong) {
        throw new Error('replacement question_options insert returned no row');
      }
      await client.db.insert(question_option_translations).values([
        { optionId: newCorrect.id, locale: 'uz', text: 'Edited correct' },
        { optionId: newWrong.id, locale: 'uz', text: 'Edited wrong' },
      ]);

      // Prove the bug this table exists to prevent: the pre-T13 shape — resolving
      // attempt_questions.option_order (a bare permutation of question_options.id)
      // against the live table — finds nothing, because the ids it references were
      // deleted by the edit above. If this assertion ever finds rows, the reproduction
      // is wrong and the test below is not actually exercising the bug.
      const [attemptQuestionRow] = await client.db
        .select({ optionOrder: attempt_questions.optionOrder })
        .from(attempt_questions)
        .where(eq(attempt_questions.id, attemptQuestionId));
      if (!attemptQuestionRow) {
        throw new Error('attempt_questions row missing');
      }
      const staleLookup = await client.db
        .select({ id: question_options.id })
        .from(question_options)
        .where(inArray(question_options.id, attemptQuestionRow.optionOrder));
      expect(staleLookup).toHaveLength(0);

      // The frozen snapshot is untouched by the delete-and-reinsert above: same ids, same
      // text, same correctness as captured at attempt start.
      const frozen = await client.db
        .select({
          optionId: attempt_question_options.optionId,
          sortOrder: attempt_question_options.sortOrder,
          text: attempt_question_options.text,
          isCorrect: attempt_question_options.isCorrect,
        })
        .from(attempt_question_options)
        .where(eq(attempt_question_options.attemptQuestionId, attemptQuestionId))
        .orderBy(asc(attempt_question_options.sortOrder));

      expect(frozen).toEqual([
        { optionId: correctOptionId, sortOrder: 0, text: 'Original correct', isCorrect: true },
        { optionId: wrongOptionId, sortOrder: 1, text: 'Original wrong', isCorrect: false },
      ]);
    });

    it('short-answer key survives a replaceShortAnswerKeys-style delete-and-reinsert — same bug class', async (context) => {
      if (!dockerAvailable || !client) {
        context.skip();
        return;
      }

      // Reproduce replaceShortAnswerKeys: delete then reinsert with a different answer.
      await client.db
        .delete(short_answer_keys)
        .where(eq(short_answer_keys.questionId, shortAnswerQuestionId));
      await client.db.insert(short_answer_keys).values({
        questionId: shortAnswerQuestionId,
        matchMode: 'exact',
        answerNorm: 'edited answer',
        answerText: 'Edited Answer',
      });

      const frozen = await client.db
        .select({
          matchMode: attempt_question_answer_keys.matchMode,
          answerNorm: attempt_question_answer_keys.answerNorm,
          answerText: attempt_question_answer_keys.answerText,
        })
        .from(attempt_question_answer_keys)
        .where(eq(attempt_question_answer_keys.attemptQuestionId, shortAnswerAttemptQuestionId));

      expect(frozen).toEqual([
        { matchMode: 'exact', answerNorm: 'original answer', answerText: 'Original Answer' },
      ]);
    });

    it('rejects an expired attempt with a NULL score_percent — graded_has_score now covers expired, not just submitted', async (context) => {
      if (!dockerAvailable || !client) {
        context.skip();
        return;
      }

      const expiredNoScoreUserId = await insertTestStudent(
        'attempts-test-student-expired-noscore',
        'attempts-test-student-expired-noscore@example.com',
      );

      let caught: unknown;
      try {
        await client.db.insert(test_attempts).values({
          testId,
          userId: expiredNoScoreUserId,
          attemptNo: 1,
          status: 'expired',
          locale: 'uz',
          pointsPossible: 10,
        });
      } catch (error) {
        caught = error;
      }

      const pgError = pgErrorOf(caught);
      expect(pgError?.code).toBe('23514');
      expect(pgError?.constraint).toBe('graded_has_score');
    });

    it('accepts an expired attempt carrying a real computed score — an expired attempt is graded, not zeroed', async (context) => {
      if (!dockerAvailable || !client) {
        context.skip();
        return;
      }

      const expiredScoredUserId = await insertTestStudent(
        'attempts-test-student-expired-scored',
        'attempts-test-student-expired-scored@example.com',
      );

      const [row] = await client.db
        .insert(test_attempts)
        .values({
          testId,
          userId: expiredScoredUserId,
          attemptNo: 1,
          status: 'expired',
          locale: 'uz',
          pointsPossible: 10,
          pointsAwarded: 6,
          scorePercent: '60.00',
          passed: true,
        })
        .returning({ id: test_attempts.id });

      expect(row).toBeDefined();
    });
  });
});
