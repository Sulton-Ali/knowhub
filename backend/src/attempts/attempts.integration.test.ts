import path from 'node:path';

import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { attempt_answers, attempt_questions, test_attempts } from '../db/schema/attempts.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { AttemptSnapshotIncompleteError } from './attempts-domain.error';
import { insertUser, seedAttemptsFixture, type AttemptsFixture } from './attempts-test-fixtures';
import { AttemptsRepository } from './attempts.repository';

/**
 * Attempt-safe side only: `AttemptsRepository`, the file `scripts/guards.sh` deliberately
 * does NOT allow-list. Fixture seeding that legitimately needs the frozen secret values
 * lives in `attempts-test-fixtures.ts` (allow-listed) instead — kept out of this file on
 * purpose, so the grep guard stays live over every line here, including the assertions.
 * `attempts-grading.integration.test.ts` covers the secret-reading side
 * (`AttemptsGradingRepository`) separately, and is allow-listed for it.
 *
 * Obligation 1 (T3 task brief): "no grep can enforce an explicit column projection" —
 * only a real Postgres row proves it. The `findAttemptById`, `findAttemptPaper` options
 * and `findRecordedAnswers` assertions below check `Object.keys(...)` for an EXACT set,
 * not `not.toHaveProperty`, and are genuinely load-bearing: all three return the
 * projected DB row itself (`findAttemptById` as `{...row, status}`, the other two
 * unreconstructed), so widening any of those projections to a bare `select()` adds a key
 * and turns the assertion red. Verified by hand: temporarily changing the
 * `attempt_question_options` projection in `attempts.repository.ts` to a bare `select()`
 * turned the options key-set assertion red (extra correctness-flag key); reverting turned
 * it green again — see the T3 report for the exact failure output.
 *
 * The top-level `findAttemptPaper` question object is NOT similarly load-bearing, and
 * deliberately so: it is built field-by-field from an explicit literal (see
 * `attempts.repository.ts`'s own header for why that is a second, independent line of
 * defence rather than a gap). Its key-set assertion below still catches an accidental new
 * field added to that literal — just not a widened upstream `select()`.
 */
describe('AttemptsRepository (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let repository: AttemptsRepository | undefined;
  let fixture: AttemptsFixture | undefined;
  let recordedAnswerId: string;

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
    fixture = await seedAttemptsFixture(client);

    const [answer] = await client.db
      .insert(attempt_answers)
      .values({
        attemptId: fixture.attemptId,
        attemptQuestionId: fixture.choiceAttemptQuestionId,
        selectedOptionIds: [fixture.correctOptionId],
      })
      .returning({ id: attempt_answers.id });
    if (!answer) {
      throw new Error('attempt_answers insert returned no row');
    }
    recordedAnswerId = answer.id;
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  it('findAttemptById: returns the attempt summary, ownership and deadline fields only', async (context) => {
    if (!dockerAvailable || !repository || !fixture) {
      context.skip();
      return;
    }

    const attempt = await repository.findAttemptById(fixture.attemptId);
    expect(attempt).toBeDefined();
    expect(attempt?.userId).toBe(fixture.studentId);
    expect(attempt?.testId).toBe(fixture.testId);
    expect(attempt?.status).toBe('in_progress');
    expect(attempt?.locale).toBe('uz');
    expect(Object.keys(attempt ?? {}).sort()).toEqual(
      [
        'id',
        'testId',
        'userId',
        'status',
        'locale',
        'startedAt',
        'deadlineAt',
        'submittedAt',
      ].sort(),
    );
  });

  it('findAttemptById: returns undefined for an unknown attempt id', async (context) => {
    if (!dockerAvailable || !repository) {
      context.skip();
      return;
    }

    const attempt = await repository.findAttemptById('00000000-0000-4000-8000-000000000000');
    expect(attempt).toBeUndefined();
  });

  it('findAttemptPaper: returns the frozen paper in sort order, with the resolved prompt and zero secret keys on any row', async (context) => {
    if (!dockerAvailable || !repository || !fixture) {
      context.skip();
      return;
    }

    const paper = await repository.findAttemptPaper(fixture.attemptId);
    expect(paper).toHaveLength(2);

    const [choice, shortAnswer] = paper;
    if (!choice || !shortAnswer) {
      throw new Error('expected both frozen questions');
    }

    expect(choice.id).toBe(fixture.choiceAttemptQuestionId);
    expect(choice.questionType).toBe('single_choice');
    expect(choice.prompt).toBe("O'zbekiston poytaxti qaysi shahar?");
    expect(Object.keys(choice).sort()).toEqual(
      [
        'id',
        'attemptId',
        'questionId',
        'questionType',
        'sortOrder',
        'pointsPossible',
        'prompt',
        'options',
      ].sort(),
    );
    expect(choice.options).toHaveLength(2);
    for (const option of choice.options) {
      // THE POINT (obligation 1): an exact key-set match, not `not.toHaveProperty` —
      // widening the attempt_question_options projection to a bare select() adds the
      // correctness flag to this object and turns this assertion red.
      expect(Object.keys(option).sort()).toEqual(
        ['id', 'attemptQuestionId', 'optionId', 'sortOrder', 'text'].sort(),
      );
    }

    expect(shortAnswer.id).toBe(fixture.shortAnswerAttemptQuestionId);
    expect(shortAnswer.questionType).toBe('short_answer');
    expect(shortAnswer.options).toEqual([]);
  });

  it('findAttemptPaper: throws AttemptSnapshotIncompleteError when a choice question has zero frozen option rows', async (context) => {
    if (!dockerAvailable || !client || !repository || !fixture) {
      context.skip();
      return;
    }

    const brokenStudentId = await insertUser(
      client,
      'attempts-repo-student-broken-choice',
      'attempts-repo-student-broken-choice@example.com',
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

    // Reproduce the bug this check exists to catch: a snapshot write that sampled the
    // question but never wrote its attempt_question_options rows.
    await client.db.insert(attempt_questions).values({
      attemptId: brokenAttempt.id,
      questionId: fixture.choiceQuestionId,
      sortOrder: 0,
      pointsPossible: 1,
    });

    await expect(repository.findAttemptPaper(brokenAttempt.id)).rejects.toBeInstanceOf(
      AttemptSnapshotIncompleteError,
    );
  });

  it('findAttemptPaper: throws AttemptSnapshotIncompleteError when a short_answer question has zero frozen key rows', async (context) => {
    if (!dockerAvailable || !client || !repository || !fixture) {
      context.skip();
      return;
    }

    const brokenStudentId = await insertUser(
      client,
      'attempts-repo-student-broken-short-answer',
      'attempts-repo-student-broken-short-answer@example.com',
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

    await client.db.insert(attempt_questions).values({
      attemptId: brokenAttempt.id,
      questionId: fixture.shortAnswerQuestionId,
      sortOrder: 0,
      pointsPossible: 1,
    });

    await expect(repository.findAttemptPaper(brokenAttempt.id)).rejects.toBeInstanceOf(
      AttemptSnapshotIncompleteError,
    );
  });

  it('findAttemptQuestionOptionIds: returns exactly the frozen option ids, in sort order, for the owning attempt', async (context) => {
    if (!dockerAvailable || !repository || !fixture) {
      context.skip();
      return;
    }

    const optionIds = await repository.findAttemptQuestionOptionIds(
      fixture.attemptId,
      fixture.choiceAttemptQuestionId,
    );
    expect(optionIds).toEqual([fixture.correctOptionId, fixture.wrongOptionId]);
  });

  it('findAttemptQuestionOptionIds: returns empty when the attempt_question does not belong to the given attempt', async (context) => {
    if (!dockerAvailable || !repository || !fixture) {
      context.skip();
      return;
    }

    // The ownership-mismatch case item 5 exists for: a real attempt_question id, but
    // paired with an attemptId it does not belong to.
    const optionIds = await repository.findAttemptQuestionOptionIds(
      '00000000-0000-4000-8000-000000000000',
      fixture.choiceAttemptQuestionId,
    );
    expect(optionIds).toEqual([]);
  });

  it('findAttemptQuestionOptionIds: returns empty for a short_answer attempt_question', async (context) => {
    if (!dockerAvailable || !repository || !fixture) {
      context.skip();
      return;
    }

    const optionIds = await repository.findAttemptQuestionOptionIds(
      fixture.attemptId,
      fixture.shortAnswerAttemptQuestionId,
    );
    expect(optionIds).toEqual([]);
  });

  it('findRecordedAnswers: returns the recorded answer with zero secret keys', async (context) => {
    if (!dockerAvailable || !repository || !fixture) {
      context.skip();
      return;
    }

    const answers = await repository.findRecordedAnswers(fixture.attemptId);
    expect(answers).toHaveLength(1);
    const [answer] = answers;
    if (!answer) {
      throw new Error('expected the recorded answer');
    }
    expect(answer.id).toBe(recordedAnswerId);
    expect(answer.attemptQuestionId).toBe(fixture.choiceAttemptQuestionId);
    expect(answer.selectedOptionIds).toEqual([fixture.correctOptionId]);
    // THE POINT (obligation 1, item 8): a direct row pass-through, so widening this
    // projection to a bare select() adds the grading result fields and turns this red.
    expect(Object.keys(answer).sort()).toEqual(
      [
        'id',
        'attemptId',
        'attemptQuestionId',
        'selectedOptionIds',
        'textAnswer',
        'answeredAt',
      ].sort(),
    );
  });
});
