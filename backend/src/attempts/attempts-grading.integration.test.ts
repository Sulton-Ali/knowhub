import path from 'node:path';

import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { attempt_questions, test_attempts } from '../db/schema/attempts.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { AttemptSnapshotIncompleteError } from './attempts-domain.error';
import { AttemptsGradingRepository } from './attempts-grading.repository';
import { insertUser, seedAttemptsFixture, type AttemptsFixture } from './attempts-test-fixtures';

/**
 * The secret-reading side: `AttemptsGradingRepository`. This file, `attempts-grading.repository.ts`
 * and `attempts-test-fixtures.ts` are the only three files in the module on the
 * `scripts/guards.sh` secret column allow-list — grading-correctness assertions
 * necessarily reference the extracted `answerNorm`/correctness values, which
 * `attempts.integration.test.ts` (the file that PROVES secrecy holds) is deliberately
 * kept clear of.
 */
describe('AttemptsGradingRepository (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let repository: AttemptsGradingRepository | undefined;
  let fixture: AttemptsFixture | undefined;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    client = createDbClient(infra.env.DATABASE_URL);
    await migrate(client.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await seedDatabase(client);

    repository = new AttemptsGradingRepository(client);
    fixture = await seedAttemptsFixture(client);
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  it('findGradingKeysForAttemptQuestionIds: extracts the correct option id and the short-answer key, nothing else', async (context) => {
    if (!dockerAvailable || !repository || !fixture) {
      context.skip();
      return;
    }

    const keys = await repository.findGradingKeysForAttemptQuestionIds([
      fixture.choiceAttemptQuestionId,
      fixture.shortAnswerAttemptQuestionId,
    ]);

    const choiceKey = keys.find((k) => k.attemptQuestionId === fixture?.choiceAttemptQuestionId);
    const shortAnswerKey = keys.find(
      (k) => k.attemptQuestionId === fixture?.shortAnswerAttemptQuestionId,
    );

    expect(choiceKey?.correctOptionIds).toEqual([fixture.correctOptionId]);
    expect(choiceKey?.answerKeys).toEqual([]);

    expect(shortAnswerKey?.correctOptionIds).toEqual([]);
    expect(shortAnswerKey?.answerKeys).toEqual([{ matchMode: 'exact', answerNorm: 'parij' }]);
  });

  it('findGradingKeysForAttemptQuestionIds: throws AttemptSnapshotIncompleteError for a choice question with zero frozen option rows — grading must never silently score it 0', async (context) => {
    if (!dockerAvailable || !client || !repository || !fixture) {
      context.skip();
      return;
    }

    const brokenStudentId = await insertUser(
      client,
      'attempts-grading-student-broken-choice',
      'attempts-grading-student-broken-choice@example.com',
    );
    const [brokenAttempt] = await client.db
      .insert(test_attempts)
      .values({
        testId: fixture.testId,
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

    const [brokenAttemptQuestion] = await client.db
      .insert(attempt_questions)
      .values({
        attemptId: brokenAttempt.id,
        questionId: fixture.choiceQuestionId,
        sortOrder: 0,
        pointsPossible: 1,
        prompt: "O'zbekiston poytaxti qaysi shahar?",
      })
      .returning({ id: attempt_questions.id });
    if (!brokenAttemptQuestion) {
      throw new Error('attempt_questions insert returned no row');
    }

    await expect(
      repository.findGradingKeysForAttemptQuestionIds([brokenAttemptQuestion.id]),
    ).rejects.toBeInstanceOf(AttemptSnapshotIncompleteError);
  });

  it('findExplanationsForQuestionIds: returns the live explanation text', async (context) => {
    if (!dockerAvailable || !repository || !fixture) {
      context.skip();
      return;
    }

    const rows = await repository.findExplanationsForQuestionIds([fixture.choiceQuestionId]);
    expect(rows).toEqual([
      {
        questionId: fixture.choiceQuestionId,
        locale: 'uz',
        explanation: 'Toshkent 1930-yildan beri poytaxt.',
      },
    ]);
  });
});
