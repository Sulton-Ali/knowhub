import path from 'node:path';

import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { auth_user } from '../db/schema/auth.schema';
import {
  question_banks,
  question_option_translations,
  question_options,
  question_translations,
  questions,
  short_answer_keys,
  tests,
} from '../db/schema/assessment.schema';
import {
  attempt_question_answer_keys,
  attempt_question_options,
  attempt_questions,
  test_attempts,
} from '../db/schema/attempts.schema';
import { categories } from '../db/schema/taxonomy.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { AttemptSnapshotIncompleteError } from './attempts-domain.error';
import { AttemptsGradingRepository } from './attempts-grading.repository';
import { AttemptsRepository } from './attempts.repository';

/**
 * Obligation 1 (T3 task brief): "no grep can enforce an explicit column projection" —
 * only a real Postgres row proves it, because a bare `.select()` and a projected
 * `.select({...})` return the exact same TypeScript shape from a mocked client. Every
 * assertion below that checks `Object.keys(...)` is deliberately exact (not
 * `not.toHaveProperty`) so that widening a projection to a bare `select()` — which adds
 * `isCorrect` to the returned row — fails the test. Verified by hand: temporarily
 * changing the `attempt_question_options` projection in `attempts.repository.ts` to a
 * bare `.select()` turns the key-set assertion red (extra `isCorrect` key); reverting
 * turns it green again. See the T3 report for the exact failure output.
 */
describe('attempts repositories (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let repository: AttemptsRepository | undefined;
  let gradingRepository: AttemptsGradingRepository | undefined;

  let testId: string;
  let teacherId: string;
  let studentId: string;

  let choiceQuestionId: string;
  let correctOptionId: string;
  let wrongOptionId: string;
  let shortAnswerQuestionId: string;

  let attemptId: string;
  let choiceAttemptQuestionId: string;
  let shortAnswerAttemptQuestionId: string;

  async function insertUser(id: string, email: string): Promise<string> {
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

    infra = await startInfraTestContainers();
    client = createDbClient(infra.env.DATABASE_URL);
    await migrate(client.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await seedDatabase(client);

    repository = new AttemptsRepository(client);
    gradingRepository = new AttemptsGradingRepository(client);

    const [category] = await client.db.select({ id: categories.id }).from(categories).limit(1);
    if (!category) {
      throw new Error('seed category missing');
    }

    teacherId = await insertUser('attempts-repo-teacher', 'attempts-repo-teacher@example.com');
    studentId = await insertUser('attempts-repo-student', 'attempts-repo-student@example.com');

    const [bank] = await client.db
      .insert(question_banks)
      .values({ ownerId: teacherId, categoryId: category.id, name: 'T3 repository test bank' })
      .returning({ id: question_banks.id });
    if (!bank) {
      throw new Error('question_banks insert returned no row');
    }

    const [testRow] = await client.db
      .insert(tests)
      .values({
        authorId: teacherId,
        categoryId: category.id,
        originalLocale: 'uz',
        questionCount: 2,
      })
      .returning({ id: tests.id });
    if (!testRow) {
      throw new Error('tests insert returned no row');
    }
    testId = testRow.id;

    // --- Choice question: live authoring rows (secrets live here, not frozen yet) ---
    const [choiceQuestion] = await client.db
      .insert(questions)
      .values({ bankId: bank.id, authorId: teacherId, type: 'single_choice', points: 1 })
      .returning({ id: questions.id });
    if (!choiceQuestion) {
      throw new Error('questions insert returned no row');
    }
    choiceQuestionId = choiceQuestion.id;

    await client.db.insert(question_translations).values({
      questionId: choiceQuestionId,
      locale: 'uz',
      prompt: "O'zbekiston poytaxti qaysi shahar?",
      explanation: 'Toshkent 1930-yildan beri poytaxt.',
    });

    const [correctOption] = await client.db
      .insert(question_options)
      .values({ questionId: choiceQuestionId, sortOrder: 0, isCorrect: true })
      .returning({ id: question_options.id });
    const [wrongOption] = await client.db
      .insert(question_options)
      .values({ questionId: choiceQuestionId, sortOrder: 1, isCorrect: false })
      .returning({ id: question_options.id });
    if (!correctOption || !wrongOption) {
      throw new Error('question_options insert returned no row');
    }
    correctOptionId = correctOption.id;
    wrongOptionId = wrongOption.id;

    await client.db.insert(question_option_translations).values([
      { optionId: correctOptionId, locale: 'uz', text: 'Toshkent' },
      { optionId: wrongOptionId, locale: 'uz', text: 'Samarqand' },
    ]);

    // --- Short-answer question ---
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
      answerNorm: 'parij',
    });

    // --- The attempt and its frozen snapshot (what attempts.repository.ts reads) ---
    const [attempt] = await client.db
      .insert(test_attempts)
      .values({
        testId,
        userId: studentId,
        attemptNo: 1,
        status: 'in_progress',
        locale: 'uz',
        pointsPossible: 2,
      })
      .returning({ id: test_attempts.id });
    if (!attempt) {
      throw new Error('test_attempts insert returned no row');
    }
    attemptId = attempt.id;

    const [choiceAttemptQuestion] = await client.db
      .insert(attempt_questions)
      .values({ attemptId, questionId: choiceQuestionId, sortOrder: 0, pointsPossible: 1 })
      .returning({ id: attempt_questions.id });
    const [shortAnswerAttemptQuestion] = await client.db
      .insert(attempt_questions)
      .values({ attemptId, questionId: shortAnswerQuestionId, sortOrder: 1, pointsPossible: 1 })
      .returning({ id: attempt_questions.id });
    if (!choiceAttemptQuestion || !shortAnswerAttemptQuestion) {
      throw new Error('attempt_questions insert returned no row');
    }
    choiceAttemptQuestionId = choiceAttemptQuestion.id;
    shortAnswerAttemptQuestionId = shortAnswerAttemptQuestion.id;

    await client.db.insert(attempt_question_options).values([
      {
        attemptQuestionId: choiceAttemptQuestionId,
        optionId: correctOptionId,
        sortOrder: 0,
        text: 'Toshkent',
        isCorrect: true,
      },
      {
        attemptQuestionId: choiceAttemptQuestionId,
        optionId: wrongOptionId,
        sortOrder: 1,
        text: 'Samarqand',
        isCorrect: false,
      },
    ]);

    await client.db.insert(attempt_question_answer_keys).values({
      attemptQuestionId: shortAnswerAttemptQuestionId,
      matchMode: 'exact',
      answerNorm: 'parij',
    });
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  it('findAttemptPaper: returns the frozen paper in sort order, with zero secret keys on any row', async (context) => {
    if (!dockerAvailable || !repository) {
      context.skip();
      return;
    }

    const paper = await repository.findAttemptPaper(attemptId);
    expect(paper).toHaveLength(2);

    const [choice, shortAnswer] = paper;
    if (!choice || !shortAnswer) {
      throw new Error('expected both frozen questions');
    }

    expect(choice.id).toBe(choiceAttemptQuestionId);
    expect(choice.questionType).toBe('single_choice');
    expect(Object.keys(choice).sort()).toEqual(
      [
        'id',
        'attemptId',
        'questionId',
        'questionType',
        'sortOrder',
        'pointsPossible',
        'options',
      ].sort(),
    );
    expect(choice.options).toHaveLength(2);
    for (const option of choice.options) {
      // THE POINT (obligation 1): an exact key-set match, not `not.toHaveProperty` —
      // widening the attempt_question_options projection to a bare select() adds
      // `isCorrect` to this object and turns this assertion red.
      expect(Object.keys(option).sort()).toEqual(
        ['id', 'attemptQuestionId', 'optionId', 'sortOrder', 'text'].sort(),
      );
    }

    expect(shortAnswer.id).toBe(shortAnswerAttemptQuestionId);
    expect(shortAnswer.questionType).toBe('short_answer');
    expect(shortAnswer.options).toEqual([]);
  });

  it('findAttemptPaper: throws AttemptSnapshotIncompleteError when a choice question has zero frozen option rows', async (context) => {
    if (!dockerAvailable || !client || !repository) {
      context.skip();
      return;
    }

    const brokenStudentId = await insertUser(
      'attempts-repo-student-broken-choice',
      'attempts-repo-student-broken-choice@example.com',
    );
    const [brokenAttempt] = await client.db
      .insert(test_attempts)
      .values({
        testId,
        userId: brokenStudentId,
        attemptNo: 1,
        status: 'in_progress',
        locale: 'uz',
        pointsPossible: 1,
      })
      .returning({ id: test_attempts.id });
    if (!brokenAttempt) {
      throw new Error('test_attempts insert returned no row');
    }

    // Reproduce the bug this check exists to catch: a snapshot write that sampled the
    // question but never wrote its attempt_question_options rows.
    await client.db.insert(attempt_questions).values({
      attemptId: brokenAttempt.id,
      questionId: choiceQuestionId,
      sortOrder: 0,
      pointsPossible: 1,
    });

    await expect(repository.findAttemptPaper(brokenAttempt.id)).rejects.toBeInstanceOf(
      AttemptSnapshotIncompleteError,
    );
  });

  it('findAttemptPaper: throws AttemptSnapshotIncompleteError when a short_answer question has zero frozen key rows', async (context) => {
    if (!dockerAvailable || !client || !repository) {
      context.skip();
      return;
    }

    const brokenStudentId = await insertUser(
      'attempts-repo-student-broken-short-answer',
      'attempts-repo-student-broken-short-answer@example.com',
    );
    const [brokenAttempt] = await client.db
      .insert(test_attempts)
      .values({
        testId,
        userId: brokenStudentId,
        attemptNo: 1,
        status: 'in_progress',
        locale: 'uz',
        pointsPossible: 1,
      })
      .returning({ id: test_attempts.id });
    if (!brokenAttempt) {
      throw new Error('test_attempts insert returned no row');
    }

    await client.db.insert(attempt_questions).values({
      attemptId: brokenAttempt.id,
      questionId: shortAnswerQuestionId,
      sortOrder: 0,
      pointsPossible: 1,
    });

    await expect(repository.findAttemptPaper(brokenAttempt.id)).rejects.toBeInstanceOf(
      AttemptSnapshotIncompleteError,
    );
  });

  it('findAttemptQuestionOptionIds: returns exactly the frozen option ids, in sort order', async (context) => {
    if (!dockerAvailable || !repository) {
      context.skip();
      return;
    }

    const optionIds = await repository.findAttemptQuestionOptionIds(choiceAttemptQuestionId);
    expect(optionIds).toEqual([correctOptionId, wrongOptionId]);
  });

  it('findAttemptQuestionOptionIds: returns empty for a short_answer attempt_question', async (context) => {
    if (!dockerAvailable || !repository) {
      context.skip();
      return;
    }

    const optionIds = await repository.findAttemptQuestionOptionIds(shortAnswerAttemptQuestionId);
    expect(optionIds).toEqual([]);
  });

  it('findGradingKeysForQuestionIds: extracts the correct option id and the short-answer key, nothing else', async (context) => {
    if (!dockerAvailable || !gradingRepository) {
      context.skip();
      return;
    }

    const keys = await gradingRepository.findGradingKeysForQuestionIds([
      choiceAttemptQuestionId,
      shortAnswerAttemptQuestionId,
    ]);

    const choiceKey = keys.find((k) => k.attemptQuestionId === choiceAttemptQuestionId);
    const shortAnswerKey = keys.find((k) => k.attemptQuestionId === shortAnswerAttemptQuestionId);

    expect(choiceKey?.correctOptionIds).toEqual([correctOptionId]);
    expect(choiceKey?.answerKeys).toEqual([]);

    expect(shortAnswerKey?.correctOptionIds).toEqual([]);
    expect(shortAnswerKey?.answerKeys).toEqual([{ matchMode: 'exact', answerNorm: 'parij' }]);
  });

  it('findExplanationsForQuestionIds: returns the live explanation text', async (context) => {
    if (!dockerAvailable || !gradingRepository) {
      context.skip();
      return;
    }

    const rows = await gradingRepository.findExplanationsForQuestionIds([choiceQuestionId]);
    expect(rows).toEqual([
      {
        questionId: choiceQuestionId,
        locale: 'uz',
        explanation: 'Toshkent 1930-yildan beri poytaxt.',
      },
    ]);
  });
});
