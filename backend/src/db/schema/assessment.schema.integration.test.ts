import path from 'node:path';

import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDbClient, createDbClient, type DbClient } from '../client';
import { seedDatabase } from '../seed';
import { auth_user } from './auth.schema';
import { test_translations } from './assessment.schema';
import { question_banks, questions, test_questions, tests } from './index';
import { categories } from './taxonomy.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../../testing/infra-containers';

const SEED_DEMO_TEST_SLUG = 'seed-demo-matematika-test';
const MIGRATIONS_FOLDER = path.join(__dirname, '../../../drizzle');

function pgErrorOf(caught: unknown): { code?: string; constraint?: string } | undefined {
  return (caught as { cause?: { code?: string; constraint?: string } } | undefined)?.cause;
}

/**
 * See docs/04-DATA-MODEL.md § 6 — Assessment, `points_override_positive` (owner ruling,
 * 2026-08-10).
 *
 * The grading transaction divides by `test_attempts.points_possible`, the frozen sum of
 * per-question `points_possible`, which comes from `test_questions.points_override` when
 * a pool row overrides it. A zero or negative override yields a divide-by-zero or a
 * negative score, so this mirrors `questions.points_positive` exactly: NULL (no override)
 * or a strictly positive integer, nothing else.
 */
describe('test_questions.points_override_positive CHECK (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let testId: string;
  let teacherId: string;
  let categoryId: string;
  let bankId: string;
  let questionCounter = 0;

  async function insertPoolQuestion(): Promise<string> {
    if (!client) {
      throw new Error('client not initialised');
    }
    const [question] = await client.db
      .insert(questions)
      .values({ bankId, authorId: teacherId, type: 'single_choice', points: 1 })
      .returning({ id: questions.id });
    if (!question) {
      throw new Error('questions insert returned no row');
    }
    return question.id;
  }

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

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

    const [category] = await client.db.select({ id: categories.id }).from(categories).limit(1);
    if (!category) {
      throw new Error('seed category missing');
    }
    categoryId = category.id;

    const [teacher] = await client.db
      .insert(auth_user)
      .values({
        id: 'assessment-schema-test-teacher',
        name: 'assessment-schema-test-teacher',
        email: 'assessment-schema-test-teacher@example.com',
      })
      .returning({ id: auth_user.id });
    if (!teacher) {
      throw new Error('failed to insert test auth_user');
    }
    teacherId = teacher.id;

    const [bank] = await client.db
      .insert(question_banks)
      .values({ ownerId: teacherId, categoryId, name: 'points_override_positive test bank' })
      .returning({ id: question_banks.id });
    if (!bank) {
      throw new Error('question_banks insert returned no row');
    }
    bankId = bank.id;
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  it('rejects points_override = 0', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const questionId = await insertPoolQuestion();

    let caught: unknown;
    try {
      await client.db.insert(test_questions).values({
        testId,
        questionId,
        sortOrder: questionCounter++,
        pointsOverride: 0,
      });
    } catch (error) {
      caught = error;
    }

    const pgError = pgErrorOf(caught);
    expect(pgError?.code).toBe('23514');
    expect(pgError?.constraint).toBe('points_override_positive');
  });

  it('rejects points_override = -1', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const questionId = await insertPoolQuestion();

    let caught: unknown;
    try {
      await client.db.insert(test_questions).values({
        testId,
        questionId,
        sortOrder: questionCounter++,
        pointsOverride: -1,
      });
    } catch (error) {
      caught = error;
    }

    const pgError = pgErrorOf(caught);
    expect(pgError?.code).toBe('23514');
    expect(pgError?.constraint).toBe('points_override_positive');
  });

  it('accepts points_override = NULL (no override)', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const questionId = await insertPoolQuestion();

    const [row] = await client.db
      .insert(test_questions)
      .values({ testId, questionId, sortOrder: questionCounter++, pointsOverride: null })
      .returning({ questionId: test_questions.questionId });

    expect(row).toEqual({ questionId });
  });

  it('accepts a positive points_override', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const questionId = await insertPoolQuestion();

    const [row] = await client.db
      .insert(test_questions)
      .values({ testId, questionId, sortOrder: questionCounter++, pointsOverride: 5 })
      .returning({ pointsOverride: test_questions.pointsOverride });

    expect(row).toEqual({ pointsOverride: 5 });
  });
});

/**
 * See docs/04-DATA-MODEL.md § 6 — Assessment, `question_count_positive` (owner ruling,
 * 2026-08-11).
 *
 * A test with `question_count = 0` would freeze an empty paper at attempt start, driving
 * `test_attempts.points_possible` to 0 and dividing by zero in the grading transaction's
 * `score_percent` formula. Zod validates this today; the database did not. Mirrors
 * `test_questions.points_override_positive` exactly: a strictly positive integer, nothing
 * else — `question_count` has no NULL case (it is `NOT NULL`, unlike `points_override`).
 */
describe('tests.question_count_positive CHECK (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let teacherId: string;
  let categoryId: string;

  async function insertTest(questionCount: number) {
    if (!client) {
      throw new Error('client not initialised');
    }
    return client.db
      .insert(tests)
      .values({
        authorId: teacherId,
        categoryId,
        originalLocale: 'uz',
        questionCount,
      })
      .returning({ id: tests.id });
  }

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    client = createDbClient(infra.env.DATABASE_URL);
    await migrate(client.db, { migrationsFolder: MIGRATIONS_FOLDER });
    await seedDatabase(client);

    const [category] = await client.db.select({ id: categories.id }).from(categories).limit(1);
    if (!category) {
      throw new Error('seed category missing');
    }
    categoryId = category.id;

    const [teacher] = await client.db
      .insert(auth_user)
      .values({
        id: 'assessment-schema-test-teacher-2',
        name: 'assessment-schema-test-teacher-2',
        email: 'assessment-schema-test-teacher-2@example.com',
      })
      .returning({ id: auth_user.id });
    if (!teacher) {
      throw new Error('failed to insert test auth_user');
    }
    teacherId = teacher.id;
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  it('rejects question_count = 0', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    let caught: unknown;
    try {
      await insertTest(0);
    } catch (error) {
      caught = error;
    }

    const pgError = pgErrorOf(caught);
    expect(pgError?.code).toBe('23514');
    expect(pgError?.constraint).toBe('question_count_positive');
  });

  it('rejects question_count = -1', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    let caught: unknown;
    try {
      await insertTest(-1);
    } catch (error) {
      caught = error;
    }

    const pgError = pgErrorOf(caught);
    expect(pgError?.code).toBe('23514');
    expect(pgError?.constraint).toBe('question_count_positive');
  });

  it('accepts a positive question_count', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const [row] = await insertTest(20);

    expect(row).toBeDefined();
  });
});
