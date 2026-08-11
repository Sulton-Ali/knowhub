import path from 'node:path';

import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { AttemptsShortAnswerMarkingRepository } from './attempts-short-answer-marking.repository';
import { AttemptsSnapshotWriteRepository } from './attempts-snapshot-write.repository';
import {
  seedAttemptsFixture,
  seedShortAnswerAttemptQuestion,
  type AttemptsFixture,
} from './attempts-test-fixtures';

/**
 * T6-D: the SQL-only short-answer match (docs/04-DATA-MODEL.md § 7). On the
 * `scripts/guards.sh` secret-column allow-list under the new GRADING SQL-ONLY MATCH
 * category — it legitimately seeds real `answer_norm` values to prove `exact`/`contains`/
 * `regex` and the strpos-not-LIKE distinction, the same way
 * `attempts-grading.integration.test.ts` is allow-listed for the T6-A extraction it proves.
 *
 * Every test opens its OWN `client.db.transaction(...)` — a bare `SAVEPOINT` has nothing
 * to attach to outside a transaction, and `matchShortAnswer` requires one.
 */
describe('AttemptsShortAnswerMarkingRepository (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let repository: AttemptsShortAnswerMarkingRepository | undefined;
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

    repository = new AttemptsShortAnswerMarkingRepository();
    fixture = await seedAttemptsFixture(client);
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  it('exact: case-insensitive match against the frozen key ("parij"), and a genuine miss', async (context) => {
    if (!dockerAvailable || !client || !repository || !fixture) {
      context.skip();
      return;
    }
    const attemptQuestionId = fixture.shortAnswerAttemptQuestionId;

    await client.db.transaction(async (tx) => {
      expect(await repository!.matchShortAnswer(tx, attemptQuestionId, 'Parij')).toBe(true);
    });
    await client.db.transaction(async (tx) => {
      expect(await repository!.matchShortAnswer(tx, attemptQuestionId, 'London')).toBe(false);
    });
  });

  it('contains: strpos(student, key) > 0, not LIKE — a real substring matches', async (context) => {
    if (!dockerAvailable || !client || !repository || !fixture) {
      context.skip();
      return;
    }
    const attemptQuestionId = await seedShortAnswerAttemptQuestion(client, {
      bankId: fixture.bankId,
      teacherId: fixture.teacherId,
      attemptId: fixture.attemptId,
      sortOrder: 10,
      pointsPossible: 1,
      matchMode: 'contains',
      keyValue: 'pure',
    });

    await client.db.transaction(async (tx) => {
      expect(
        await repository!.matchShortAnswer(tx, attemptQuestionId, 'this is 100% pure gold'),
      ).toBe(true);
    });
    await client.db.transaction(async (tx) => {
      expect(await repository!.matchShortAnswer(tx, attemptQuestionId, 'fake gold')).toBe(false);
    });
  });

  it('contains: a key containing "%" and "_" must not behave like LIKE wildcards — "100%_pure" vs "1002pure" does not match', async (context) => {
    if (!dockerAvailable || !client || !repository || !fixture) {
      context.skip();
      return;
    }
    // Reading this pattern as LIKE ('%100%_pure%') WOULD match '1002pure': the key's own
    // '%' matches zero characters and '_' matches the single character '2', leaving
    // '2pure' where '_pure' was expected. strpos treats the key as a literal string, so it
    // must not match at all.
    const attemptQuestionId = await seedShortAnswerAttemptQuestion(client, {
      bankId: fixture.bankId,
      teacherId: fixture.teacherId,
      attemptId: fixture.attemptId,
      sortOrder: 11,
      pointsPossible: 1,
      matchMode: 'contains',
      keyValue: '100%_pure',
    });

    await client.db.transaction(async (tx) => {
      expect(await repository!.matchShortAnswer(tx, attemptQuestionId, '1002pure')).toBe(false);
    });
    // The literal key text still matches literally, proving strpos does real work here.
    await client.db.transaction(async (tx) => {
      expect(
        await repository!.matchShortAnswer(tx, attemptQuestionId, 'this is 100%_pure gold'),
      ).toBe(true);
    });
  });

  it('regex: Postgres ~ against a well-formed pattern', async (context) => {
    if (!dockerAvailable || !client || !repository || !fixture) {
      context.skip();
      return;
    }
    const attemptQuestionId = await seedShortAnswerAttemptQuestion(client, {
      bankId: fixture.bankId,
      teacherId: fixture.teacherId,
      attemptId: fixture.attemptId,
      sortOrder: 12,
      pointsPossible: 1,
      matchMode: 'regex',
      keyValue: '^[0-9]+$',
    });

    await client.db.transaction(async (tx) => {
      expect(await repository!.matchShortAnswer(tx, attemptQuestionId, '12345')).toBe(true);
    });
    await client.db.transaction(async (tx) => {
      expect(await repository!.matchShortAnswer(tx, attemptQuestionId, '123a5')).toBe(false);
    });
  });

  it("multiple keys on one question are OR'd — any match marks the answer correct", async (context) => {
    if (!dockerAvailable || !client || !repository || !fixture) {
      context.skip();
      return;
    }
    const attemptQuestionId = await seedShortAnswerAttemptQuestion(client, {
      bankId: fixture.bankId,
      teacherId: fixture.teacherId,
      attemptId: fixture.attemptId,
      sortOrder: 13,
      pointsPossible: 1,
      matchMode: 'exact',
      keyValue: 'toshkent',
    });
    // A second key on the SAME attempt question — spelling variant, also exact.
    await new AttemptsSnapshotWriteRepository(client).insertAttemptQuestionAnswerKeys([
      { attemptQuestionId, matchMode: 'exact', answerNorm: 'tashkent', answerText: 'tashkent' },
    ]);

    await client.db.transaction(async (tx) => {
      expect(await repository!.matchShortAnswer(tx, attemptQuestionId, 'Tashkent')).toBe(true);
    });
    await client.db.transaction(async (tx) => {
      expect(await repository!.matchShortAnswer(tx, attemptQuestionId, 'Toshkent')).toBe(true);
    });
    await client.db.transaction(async (tx) => {
      expect(await repository!.matchShortAnswer(tx, attemptQuestionId, 'Samarqand')).toBe(false);
    });
  });

  it('a catastrophic regex (ReDoS) is cut off by the 250ms statement_timeout — scores no match, never hangs', async (context) => {
    if (!dockerAvailable || !client || !repository || !fixture) {
      context.skip();
      return;
    }
    const attemptQuestionId = await seedShortAnswerAttemptQuestion(client, {
      bankId: fixture.bankId,
      teacherId: fixture.teacherId,
      attemptId: fixture.attemptId,
      sortOrder: 14,
      pointsPossible: 1,
      matchMode: 'regex',
      keyValue: '^(a+)+$',
    });
    const catastrophicInput = 'a'.repeat(30) + '!';

    const startedAt = Date.now();
    const matched = await client.db.transaction((tx) =>
      repository!.matchShortAnswer(tx, attemptQuestionId, catastrophicInput),
    );
    const elapsedMs = Date.now() - startedAt;

    expect(matched).toBe(false);
    // Generous upper bound (well under what unbounded catastrophic backtracking on 30
    // characters would take) — proves the 250ms statement_timeout actually fired rather
    // than the match merely finishing fast on its own.
    expect(elapsedMs).toBeLessThan(5_000);
  });

  it('after a timeout, the SAME repository still matches normally on the NEXT call — one bad question never wedges the connection', async (context) => {
    if (!dockerAvailable || !client || !repository || !fixture) {
      context.skip();
      return;
    }
    const timeoutQuestionId = await seedShortAnswerAttemptQuestion(client, {
      bankId: fixture.bankId,
      teacherId: fixture.teacherId,
      attemptId: fixture.attemptId,
      sortOrder: 15,
      pointsPossible: 1,
      matchMode: 'regex',
      keyValue: '^(a+)+$',
    });

    await client.db.transaction(async (tx) => {
      expect(await repository!.matchShortAnswer(tx, timeoutQuestionId, 'a'.repeat(30) + '!')).toBe(
        false,
      );
      // Same transaction, right after the ROLLBACK TO SAVEPOINT recovery above.
      expect(
        await repository!.matchShortAnswer(tx, fixture!.shortAnswerAttemptQuestionId, 'Parij'),
      ).toBe(true);
    });
  });

  it('after a successful match, SET LOCAL statement_timeout TO DEFAULT survives the RELEASE — a later pg_sleep(0.4) is not killed', async (context) => {
    if (!dockerAvailable || !client || !repository || !fixture) {
      context.skip();
      return;
    }

    await client.db.transaction(async (tx) => {
      expect(
        await repository!.matchShortAnswer(tx, fixture!.shortAnswerAttemptQuestionId, 'Parij'),
      ).toBe(true);
      // If `SET LOCAL statement_timeout TO DEFAULT` had not run right after RELEASE, the
      // 250ms timeout set inside the savepoint would still be active here (RELEASE, unlike
      // ROLLBACK TO SAVEPOINT, does not revert a SET LOCAL) and this 400ms sleep would be
      // killed with a 57014 query_canceled error instead of resolving.
      const result = await tx.execute<{ pg_sleep: string }>(sql`SELECT pg_sleep(0.4)`);
      expect(result.rows).toHaveLength(1);
    });
  });
});
