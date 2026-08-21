import path from 'node:path';

import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDbClient, createDbClient, type Db, type DbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { AttemptSnapshotIncompleteError } from './attempts-domain.error';
import { AttemptsGradingReadRepository } from './attempts-grading-read.repository';
import { seedGradingFixture } from './attempts-test-fixtures';

/**
 * T6-E2 — `AttemptsGradingReadRepository`, against real Postgres. Every assertion here is
 * about what the query returns, not about grading policy (that is
 * `attempts-grading.service.integration.test.ts`).
 */
describe('AttemptsGradingReadRepository (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let repository: AttemptsGradingReadRepository | undefined;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    client = createDbClient(infra.env.DATABASE_URL);
    await migrate(client.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await seedDatabase(client);

    repository = new AttemptsGradingReadRepository();
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  function ready(): { db: Db; dbClient: DbClient; repo: AttemptsGradingReadRepository } {
    if (!client || !repository) {
      throw new Error('fixture not ready — a test ran without checking dockerAvailable first');
    }
    return { db: client.db, dbClient: client, repo: repository };
  }

  it('findGradingPaper: resolves the correct-option-id set per question, in sort order, and reports no correct set for short_answer', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { dbClient, repo } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'paper-basic',
      questions: [
        { type: 'single_choice', pointsPossible: 4, options: [true, false] },
        {
          type: 'multi_choice',
          pointsPossible: 9,
          options: [true, true, false],
        },
        { type: 'short_answer', pointsPossible: 2, matchMode: 'exact', keyValue: 'parij' },
      ],
    });

    const paper = await dbClient.db.transaction((tx) =>
      repo.findGradingPaper(tx, fixture.attemptId),
    );

    expect(paper.map((q) => q.attemptQuestionId)).toEqual([
      fixture.questions[0]!.attemptQuestionId,
      fixture.questions[1]!.attemptQuestionId,
      fixture.questions[2]!.attemptQuestionId,
    ]);

    expect(paper[0]).toEqual({
      attemptQuestionId: fixture.questions[0]!.attemptQuestionId,
      questionType: 'single_choice',
      pointsPossible: 4,
      correctOptionIds: [fixture.questions[0]!.optionIds[0]],
    });
    expect(paper[1]).toEqual({
      attemptQuestionId: fixture.questions[1]!.attemptQuestionId,
      questionType: 'multi_choice',
      pointsPossible: 9,
      correctOptionIds: [fixture.questions[1]!.optionIds[0], fixture.questions[1]!.optionIds[1]],
    });
    expect(paper[2]).toEqual({
      attemptQuestionId: fixture.questions[2]!.attemptQuestionId,
      questionType: 'short_answer',
      pointsPossible: 2,
      correctOptionIds: [],
    });
  });

  it('findGradingPaper: throws AttemptSnapshotIncompleteError for a choice question with zero frozen option rows', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { dbClient, repo } = ready();

    // options: [] freezes the attempt_question with NO attempt_question_options rows —
    // the broken-snapshot case findGradingPaper must refuse to silently score 0.
    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'paper-broken',
      questions: [{ type: 'single_choice', pointsPossible: 1, options: [] }],
    });

    await expect(
      dbClient.db.transaction((tx) => repo.findGradingPaper(tx, fixture.attemptId)),
    ).rejects.toBeInstanceOf(AttemptSnapshotIncompleteError);
  });

  it('findRecordedAnswers: returns only the questions the student actually answered', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { dbClient, repo } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'answers-basic',
      questions: [
        {
          type: 'single_choice',
          pointsPossible: 1,
          options: [true, false],
          answer: { selectedOptionIndexes: [0] },
        },
        {
          type: 'short_answer',
          pointsPossible: 1,
          matchMode: 'exact',
          keyValue: 'parij',
          // No `answer` block at all — never reached.
        },
        {
          type: 'short_answer',
          pointsPossible: 1,
          matchMode: 'exact',
          keyValue: 'parij',
          answer: { textAnswer: '   ' },
        },
      ],
    });

    const answers = await dbClient.db.transaction((tx) =>
      repo.findRecordedAnswers(tx, fixture.attemptId),
    );

    expect(answers).toHaveLength(2);
    const byQuestion = new Map(answers.map((a) => [a.attemptQuestionId, a]));

    expect(byQuestion.get(fixture.questions[0]!.attemptQuestionId)).toEqual({
      attemptQuestionId: fixture.questions[0]!.attemptQuestionId,
      selectedOptionIds: [fixture.questions[0]!.optionIds[0]],
      textAnswer: null,
    });
    // The unreached question (index 1) has NO row at all.
    expect(byQuestion.has(fixture.questions[1]!.attemptQuestionId)).toBe(false);
    expect(byQuestion.get(fixture.questions[2]!.attemptQuestionId)).toEqual({
      attemptQuestionId: fixture.questions[2]!.attemptQuestionId,
      selectedOptionIds: [],
      textAnswer: '   ',
    });
  });
});
