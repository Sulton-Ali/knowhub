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

  it('findGradingPaper: resolves question type and per-question points, in sort order, for every question type', async (context) => {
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
    });
    expect(paper[1]).toEqual({
      attemptQuestionId: fixture.questions[1]!.attemptQuestionId,
      questionType: 'multi_choice',
      pointsPossible: 9,
    });
    expect(paper[2]).toEqual({
      attemptQuestionId: fixture.questions[2]!.attemptQuestionId,
      questionType: 'short_answer',
      pointsPossible: 2,
    });
  });

  // Review round 3, reviewer 1: the test above asserts an order, but its fixture inserted
  // the questions IN sort order, so Postgres returned them that way from the heap whether
  // the query ordered them or not — deleting `.orderBy(asc(sortOrder))` left it green.
  // Here `sort_order` is deliberately the REVERSE of insertion order, so heap order and
  // sort order disagree and only a real ORDER BY can produce the expected list.
  it('findGradingPaper: returns questions in sort_order, not in the order they were inserted', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { dbClient, repo } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'paper-sort-order',
      questions: [
        { type: 'single_choice', pointsPossible: 1, options: [true, false], sortOrder: 2 },
        { type: 'single_choice', pointsPossible: 2, options: [true, false], sortOrder: 1 },
        { type: 'single_choice', pointsPossible: 3, options: [true, false], sortOrder: 0 },
      ],
    });

    const paper = await dbClient.db.transaction((tx) =>
      repo.findGradingPaper(tx, fixture.attemptId),
    );

    expect(paper.map((q) => q.attemptQuestionId)).toEqual([
      fixture.questions[2]!.attemptQuestionId,
      fixture.questions[1]!.attemptQuestionId,
      fixture.questions[0]!.attemptQuestionId,
    ]);
    // The points differ per question, so a list that is merely the right LENGTH in the
    // wrong order cannot satisfy this.
    expect(paper.map((q) => q.pointsPossible)).toEqual([3, 2, 1]);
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

  // Review round 3, reviewer 1: `assertSnapshotComplete` has TWO branches, and only the
  // choice one above was reachable from this suite — the fixture refused to build a
  // short_answer question without a key. So the short_answer half of the invariant, which
  // `findGradingPaper` depends on just as much, had no coverage at all.
  it('findGradingPaper: throws AttemptSnapshotIncompleteError for a short_answer question with zero frozen key rows', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { dbClient, repo } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'paper-broken-short-answer',
      questions: [{ type: 'short_answer', pointsPossible: 1, freezeAnswerKey: false }],
    });

    await expect(
      dbClient.db.transaction((tx) => repo.findGradingPaper(tx, fixture.attemptId)),
    ).rejects.toBeInstanceOf(AttemptSnapshotIncompleteError);
  });

  // Review round 4: the two fixture guards added to close both reviewers' MINORs are
  // themselves new code, and a guard nobody proves fires is the very defect this task
  // keeps paying for. Both are refusals, so both are pinned by asserting the throw.
  it('seedGradingFixture: refuses a short_answer spec that both suppresses and supplies the key', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { dbClient } = ready();

    await expect(
      seedGradingFixture(dbClient, {
        suffix: 'contradictory-answer-key',
        questions: [
          {
            type: 'short_answer',
            pointsPossible: 1,
            freezeAnswerKey: false,
            matchMode: 'exact',
            keyValue: 'parij',
          },
        ],
      }),
    ).rejects.toThrow(/freezeAnswerKey: false but also supplies matchMode\/keyValue/);
  });

  it('seedGradingFixture: refuses a duplicate sortOrder, which would make ORDER BY a nondeterministic tie', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { dbClient } = ready();

    await expect(
      seedGradingFixture(dbClient, {
        suffix: 'duplicate-sort-order',
        questions: [
          { type: 'single_choice', pointsPossible: 1, options: [true, false], sortOrder: 0 },
          { type: 'single_choice', pointsPossible: 1, options: [true, false], sortOrder: 0 },
        ],
      }),
    ).rejects.toThrow(/duplicate sortOrder 0/);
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
