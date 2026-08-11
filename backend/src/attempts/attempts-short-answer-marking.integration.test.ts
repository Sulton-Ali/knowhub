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

  it('per-key isolation: a GOOD key seeded BEFORE a bad-regex key on the same question still matches', async (context) => {
    if (!dockerAvailable || !client || !repository || !fixture) {
      context.skip();
      return;
    }
    const attemptQuestionId = await seedShortAnswerAttemptQuestion(client, {
      bankId: fixture.bankId,
      teacherId: fixture.teacherId,
      attemptId: fixture.attemptId,
      sortOrder: 17,
      pointsPossible: 1,
      matchMode: 'exact',
      keyValue: 'berlin',
    });
    await new AttemptsSnapshotWriteRepository(client).insertAttemptQuestionAnswerKeys([
      { attemptQuestionId, matchMode: 'regex', answerNorm: '(', answerText: '(' },
    ]);

    await client.db.transaction(async (tx) => {
      expect(await repository!.matchShortAnswer(tx, attemptQuestionId, 'Berlin')).toBe(true);
    });
  });

  it('per-key isolation: a BAD-regex key seeded BEFORE the good key on the same question still matches', async (context) => {
    if (!dockerAvailable || !client || !repository || !fixture) {
      context.skip();
      return;
    }
    // The same two keys as the test above, in the OPPOSITE insertion order — and this is
    // the ordering that used to lose the student's point. With one `EXISTS` OR-ing every
    // key, Postgres scans this tiny table in physical (= insertion) order, hits the
    // unbalanced `(` first, raises 2201B before the good `berlin` key is ever evaluated,
    // and the catch scored the WHOLE question 0. Per-key savepoints make the bad key cost
    // only itself. Both orders are seeded, as two separate questions, precisely because
    // neither order alone proves order-independence.
    const attemptQuestionId = await seedShortAnswerAttemptQuestion(client, {
      bankId: fixture.bankId,
      teacherId: fixture.teacherId,
      attemptId: fixture.attemptId,
      sortOrder: 18,
      pointsPossible: 1,
      matchMode: 'regex',
      keyValue: '(',
    });
    await new AttemptsSnapshotWriteRepository(client).insertAttemptQuestionAnswerKeys([
      { attemptQuestionId, matchMode: 'exact', answerNorm: 'berlin', answerText: 'Berlin' },
    ]);

    await client.db.transaction(async (tx) => {
      expect(await repository!.matchShortAnswer(tx, attemptQuestionId, 'Berlin')).toBe(true);
    });
    // A genuinely wrong answer is still wrong — the good key has to do real work here, not
    // just exist.
    await client.db.transaction(async (tx) => {
      expect(await repository!.matchShortAnswer(tx, attemptQuestionId, 'Munich')).toBe(false);
    });
  });

  it('per-key isolation: several bad keys plus one good key still matches', async (context) => {
    if (!dockerAvailable || !client || !repository || !fixture) {
      context.skip();
      return;
    }
    const attemptQuestionId = await seedShortAnswerAttemptQuestion(client, {
      bankId: fixture.bankId,
      teacherId: fixture.teacherId,
      attemptId: fixture.attemptId,
      sortOrder: 19,
      pointsPossible: 1,
      matchMode: 'regex',
      keyValue: '(',
    });
    // `[` and `*` are the other two shapes Postgres rejects at compile time: an unclosed
    // bracket expression and a quantifier with nothing to quantify.
    await new AttemptsSnapshotWriteRepository(client).insertAttemptQuestionAnswerKeys([
      { attemptQuestionId, matchMode: 'regex', answerNorm: '[', answerText: '[' },
      { attemptQuestionId, matchMode: 'regex', answerNorm: '*', answerText: '*' },
      { attemptQuestionId, matchMode: 'exact', answerNorm: 'wien', answerText: 'Wien' },
    ]);

    await client.db.transaction(async (tx) => {
      expect(await repository!.matchShortAnswer(tx, attemptQuestionId, 'Wien')).toBe(true);
    });
  });

  it('per-key isolation: a question where EVERY key is bad scores no match and leaves the transaction usable', async (context) => {
    if (!dockerAvailable || !client || !repository || !fixture) {
      context.skip();
      return;
    }
    const attemptQuestionId = await seedShortAnswerAttemptQuestion(client, {
      bankId: fixture.bankId,
      teacherId: fixture.teacherId,
      attemptId: fixture.attemptId,
      sortOrder: 20,
      pointsPossible: 1,
      matchMode: 'regex',
      keyValue: '(',
    });
    await new AttemptsSnapshotWriteRepository(client).insertAttemptQuestionAnswerKeys([
      { attemptQuestionId, matchMode: 'regex', answerNorm: '[', answerText: '[' },
    ]);

    await client.db.transaction(async (tx) => {
      expect(await repository!.matchShortAnswer(tx, attemptQuestionId, 'anything')).toBe(false);
      // Two failed keys back to back, each recovered by its own ROLLBACK TO / RELEASE pair:
      // the SAME transaction is still usable for a different, good question afterwards.
      expect(
        await repository!.matchShortAnswer(tx, fixture!.shortAnswerAttemptQuestionId, 'Parij'),
      ).toBe(true);
    });
  });

  it('an invalid regex key raises Postgres 2201B deterministically, is recovered by ROLLBACK TO SAVEPOINT, and scores no match', async (context) => {
    if (!dockerAvailable || !client || !repository || !fixture) {
      context.skip();
      return;
    }
    // `(` is not a wall-clock ReDoS probe: Postgres' regex compiler rejects an unbalanced
    // parenthesis INSTANTLY with SQLSTATE 2201B (invalid_regular_expression), verified
    // directly against Postgres 18.4 (`SELECT 'abc' ~ '(';` errors in well under a
    // millisecond, no `statement_timeout` involved at all). A wall-clock assertion proves
    // nothing here or for a genuine timeout: Postgres 18.4's regex engine is not a naive
    // backtracker, so `^(a+)+$` against 30 `a`s + `!` (the previous version of this test)
    // returns a fast, SUCCESSFUL non-match in ~7ms — `matched === false` was satisfied by
    // the regex engine finishing quickly on its own, not by the timeout firing, and the
    // `catch` block below (and its `ROLLBACK TO SAVEPOINT` recovery) never ran.
    const attemptQuestionId = await seedShortAnswerAttemptQuestion(client, {
      bankId: fixture.bankId,
      teacherId: fixture.teacherId,
      attemptId: fixture.attemptId,
      sortOrder: 14,
      pointsPossible: 1,
      matchMode: 'regex',
      keyValue: '(',
    });

    await client.db.transaction(async (tx) => {
      // The failing match itself scores no match rather than throwing out of
      // matchShortAnswer.
      expect(await repository!.matchShortAnswer(tx, attemptQuestionId, 'anything')).toBe(false);
      // Observable recovery (not a log assertion): the SAME transaction is still usable
      // right after the ROLLBACK TO SAVEPOINT recovery above, and a normal match on a
      // DIFFERENT question in that same transaction still returns the correct result. If
      // `ROLLBACK TO SAVEPOINT attempts_short_answer_match` were removed from the `catch`
      // block, Postgres would leave this transaction aborted, and the very next
      // `SAVEPOINT attempts_short_answer_match` statement issued below (the first
      // statement of the next `matchShortAnswer` call, itself outside any try/catch) would
      // throw `current transaction is aborted, commands ignored until end of transaction
      // block` — turning this `await expect(...)` into a rejected promise and failing this
      // test. This is the mutation this test is written to catch.
      expect(
        await repository!.matchShortAnswer(tx, fixture!.shortAnswerAttemptQuestionId, 'Parij'),
      ).toBe(true);
    });
  });

  it('a second invalid-regex failure in the SAME transaction does not accumulate savepoints — each failure is fully released, not just rolled back to', async (context) => {
    if (!dockerAvailable || !client || !repository || !fixture) {
      context.skip();
      return;
    }
    // Two DIFFERENT questions, each with an invalid regex key, matched back to back in one
    // transaction. `SAVEPOINT attempts_short_answer_match` reuses the same name every call
    // — if the first failure's `ROLLBACK TO SAVEPOINT` left that savepoint still defined
    // (Postgres does not drop a savepoint on `ROLLBACK TO`, only on `RELEASE`), the second
    // call's `SAVEPOINT attempts_short_answer_match` would SHADOW it rather than reuse the
    // slot. That shadowing is not directly observable through `matchShortAnswer`'s boolean
    // return (both calls still resolve `false` either way) — what it would actually break
    // is a later `RELEASE`/`ROLLBACK TO` by the same name only ever reaching the innermost
    // shadow, per docs/04-DATA-MODEL.md § 7's "one savepoint per question, released or
    // rolled back". This test pins the observable half (repeated failures never throw or
    // wedge the transaction) as a regression guard; the savepoint-count claim itself is
    // verified directly against Postgres 18.4 in the class-level doc comment.
    const firstBadQuestionId = await seedShortAnswerAttemptQuestion(client, {
      bankId: fixture.bankId,
      teacherId: fixture.teacherId,
      attemptId: fixture.attemptId,
      sortOrder: 15,
      pointsPossible: 1,
      matchMode: 'regex',
      keyValue: '(',
    });
    const secondBadQuestionId = await seedShortAnswerAttemptQuestion(client, {
      bankId: fixture.bankId,
      teacherId: fixture.teacherId,
      attemptId: fixture.attemptId,
      sortOrder: 16,
      pointsPossible: 1,
      matchMode: 'regex',
      keyValue: '(',
    });

    await client.db.transaction(async (tx) => {
      expect(await repository!.matchShortAnswer(tx, firstBadQuestionId, 'anything')).toBe(false);
      expect(await repository!.matchShortAnswer(tx, secondBadQuestionId, 'anything')).toBe(false);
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
