import path from 'node:path';

import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { test_attempts } from '../db/schema/attempts.schema';
import { BadgesEvaluationService } from '../badges/badges-evaluation.service';
import { BadgesRepository } from '../badges/badges.repository';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { seedGradingFixture } from './attempts-test-fixtures';

/**
 * T7 acceptance 8a — proves, against REAL Postgres with TWO real pool connections, the
 * exact mechanism `AttemptsPostGradingService`'s own header states as the reason badge
 * evaluation must run strictly after the grading transaction commits: a still-open,
 * uncommitted transaction is invisible to every OTHER connection under READ COMMITTED,
 * `BadgesEvaluationService#evaluateBadgesForUser` opens its OWN transaction (its own
 * header, `attempts-grading.service.ts`'s file this task must not touch, forbids proving
 * this by literally moving the call inside `gradeAttempt`'s transaction) — so calling it
 * from inside a still-open grading write under-awards.
 *
 * This is the "strongest available proxy" the task instructions call for when the direct
 * mutation is off-limits: it does not edit `attempts-grading.service.ts` at all, and
 * instead reproduces the two-connection shape directly — writing a qualifying PASS inside
 * a transaction this test holds open, calling the REAL `evaluateBadgesForUser` while that
 * transaction is still uncommitted, then again after it commits. If a future change ever
 * moved the real call site inside `gradeAttempt`'s transaction, it would reproduce exactly
 * this shape and hit exactly this under-award.
 */
describe('Badge evaluation racing an open grading-shaped transaction (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let badgesEvaluationService: BadgesEvaluationService | undefined;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    client = createDbClient(infra.env.DATABASE_URL);
    await migrate(client.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await seedDatabase(client);

    badgesEvaluationService = new BadgesEvaluationService(client, new BadgesRepository(client));
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  it('under-awards when asked BEFORE the qualifying write commits, and awards correctly once it has', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    if (!client || !badgesEvaluationService) {
      throw new Error('fixture not ready');
    }
    const db = client.db;
    const service = badgesEvaluationService;

    // A fresh student's `in_progress` attempt on a passing paper — this student has never
    // passed anything, so flipping this ONE row to `submitted`/`passed: true` is exactly
    // what would make `first-pass` (`tests_passed >= 1`) newly true.
    // Two questions, deliberately not a 100% paper: a perfect score would also satisfy
    // the seeded `perfect-score` rule, which would make the "after commit" assertion a
    // two-badge array and complicate this test with a fact it does not exist to prove.
    const fixture = await seedGradingFixture(client, {
      suffix: 'badges-transaction-boundary',
      passScorePercent: '50.00',
      questions: [
        { type: 'single_choice', pointsPossible: 1, options: [true, false] },
        { type: 'single_choice', pointsPossible: 1, options: [true, false] },
      ],
    });

    let sawZeroBadgesWhileUncommitted = false;
    await db.transaction(async (tx) => {
      // The write this test stands in for `gradeAttempt`'s terminal UPDATE — same shape,
      // same columns, on the SAME held connection/transaction (`tx`).
      await tx
        .update(test_attempts)
        .set({ status: 'submitted', passed: true, scorePercent: '50.00', pointsAwarded: 1 })
        .where(eq(test_attempts.id, fixture.attemptId));

      // Called INSIDE the still-open transaction, exactly the mistake this test exists to
      // catch. `evaluateBadgesForUser` reads through `this.dbClient.db` (`client`, NOT
      // `tx`) — a genuinely SEPARATE pool connection that, under READ COMMITTED, cannot
      // see `tx`'s uncommitted UPDATE above.
      const newBadgesWhileUncommitted = await service.evaluateBadgesForUser(
        fixture.studentId,
        'uz',
      );
      sawZeroBadgesWhileUncommitted = newBadgesWhileUncommitted.length === 0;

      // Not rolled back — this transaction commits when the callback returns normally,
      // same as `gradeAttempt`'s does.
    });

    expect(sawZeroBadgesWhileUncommitted).toBe(true);

    // Now that the write has committed, the SAME call sees it and awards correctly — this
    // is `AttemptsPostGradingService.runAfterFreshPass`'s actual call site, timed
    // correctly (after `gradeAttempt`'s transaction has returned).
    const newBadgesAfterCommit = await service.evaluateBadgesForUser(fixture.studentId, 'uz');
    expect(newBadgesAfterCommit).toEqual([{ slug: 'first-pass', name: "Birinchi g'alaba" }]);
  });
});
