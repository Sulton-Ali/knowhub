import path from 'node:path';

import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DbExecutor } from '../audit/audit.repository';
import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { AttemptsMarkingService } from './attempts-marking.service';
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
  let markingService: AttemptsMarkingService | undefined;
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
    markingService = new AttemptsMarkingService(repository);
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

  it('kh_unaccent is load-bearing in all three modes — an accented student answer still matches an unaccented key', async (context) => {
    if (!dockerAvailable || !client || !repository || !fixture) {
      context.skip();
      return;
    }
    // docs/04-DATA-MODEL.md § 7 names `kh_unaccent`'s absence from JavaScript as the FIRST
    // reason the comparison cannot move to Node, yet nothing else in this file carries an
    // accent, so `lower(kh_unaccent(trim(...)))` could be reduced to `lower(trim(...))`
    // with every other test still green. Verified against Postgres 18.4:
    // `lower(kh_unaccent(trim('Parìj')))` is `parij`, `lower(trim('Parìj'))` is `parìj`.
    const containsQuestionId = await seedShortAnswerAttemptQuestion(client, {
      bankId: fixture.bankId,
      teacherId: fixture.teacherId,
      attemptId: fixture.attemptId,
      sortOrder: 21,
      pointsPossible: 1,
      matchMode: 'contains',
      keyValue: 'parij',
    });
    const regexQuestionId = await seedShortAnswerAttemptQuestion(client, {
      bankId: fixture.bankId,
      teacherId: fixture.teacherId,
      attemptId: fixture.attemptId,
      sortOrder: 22,
      pointsPossible: 1,
      matchMode: 'regex',
      keyValue: '^parij$',
    });

    // `exact`, against the shared fixture question's frozen `parij` key.
    await client.db.transaction(async (tx) => {
      expect(
        await repository!.matchShortAnswer(tx, fixture!.shortAnswerAttemptQuestionId, 'Parìj'),
      ).toBe(true);
    });
    await client.db.transaction(async (tx) => {
      expect(await repository!.matchShortAnswer(tx, containsQuestionId, 'Bu Parìj shahri')).toBe(
        true,
      );
    });
    await client.db.transaction(async (tx) => {
      expect(await repository!.matchShortAnswer(tx, regexQuestionId, 'Parìj')).toBe(true);
    });
  });

  it('a NON-regex key made of regex metacharacters is a literal, not a pattern — an exact key of "(" matches "(" and raises no 2201B', async (context) => {
    if (!dockerAvailable || !client || !repository || !fixture) {
      context.skip();
      return;
    }
    // Safe today only because each branch of the match expression is guarded by its own
    // `match_mode = ...` conjunct, so `~` never sees a key a teacher authored as `exact`.
    // Nothing pinned that: a refactor that hoisted the comparison out of the CASE-like OR
    // would turn this key into an invalid regex, and `matchShortAnswer` would answer
    // `false` through the 2201B recovery path instead of `true`.
    const attemptQuestionId = await seedShortAnswerAttemptQuestion(client, {
      bankId: fixture.bankId,
      teacherId: fixture.teacherId,
      attemptId: fixture.attemptId,
      sortOrder: 23,
      pointsPossible: 1,
      matchMode: 'exact',
      keyValue: '(',
    });

    await client.db.transaction(async (tx) => {
      expect(await repository!.matchShortAnswer(tx, attemptQuestionId, '(')).toBe(true);
      // Still a real comparison, not a blanket true — and the transaction is untouched,
      // which it would not be had the key been compiled as a regex.
      expect(await repository!.matchShortAnswer(tx, attemptQuestionId, ')')).toBe(false);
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

  it('per-key isolation: a good key INSERTED first, alongside a bad-regex key on the same question, still matches', async (context) => {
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

  it('per-key isolation: a bad-regex key INSERTED first, alongside the good key on the same question, still matches', async (context) => {
    if (!dockerAvailable || !client || !repository || !fixture) {
      context.skip();
      return;
    }
    // The same two keys as the test above, in the OPPOSITE insertion order. Under the old
    // single `EXISTS` OR-ing every key, THIS was the ordering that lost the student's
    // point: Postgres scanned this tiny table in physical (= insertion) order, hit the
    // unbalanced `(` first, raised 2201B before the good `berlin` key was ever evaluated,
    // and the catch scored the WHOLE question 0. Both insertion orders are seeded, as two
    // separate questions, precisely because neither alone proves order-independence.
    //
    // Neither test's title describes the CURRENT evaluation order, and deliberately so.
    // `matchShortAnswer` reads the keys `ORDER BY id`, and `id` is a random UUID, so the
    // per-key loop visits them in an order unrelated to insertion. That is the point:
    // per-key savepoints make a bad key cost only itself, so the order stopped mattering
    // at all and either arrangement must return the same answer.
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

  it('the 250ms statement_timeout actually FIRES — a key that would match given ~1.5s is killed and scores no match, and the transaction survives', async (context) => {
    if (!dockerAvailable || !client || !repository || !fixture) {
      context.skip();
      return;
    }
    // The one test that pins `SET LOCAL statement_timeout = '250ms'` itself. Every other
    // test here passes with that line deleted, which would quietly remove the hard timeout
    // docs/04-DATA-MODEL.md § 7 names as the THIRD reason matching cannot move to Node.
    //
    // The probe is chosen so the CAP, not the regex engine, decides the answer. Measured
    // against Postgres 18.4 (the pinned server), `lower(kh_unaccent(trim(<2000 'a's>))) ~
    // '^((a{1,30}){1,30}){1,30}\1?$'` returns TRUE in 1.5–1.9s uncapped: the back-reference
    // forces the backtracking engine, and the triple-nested bounded quantifier is the
    // largest NFA Postgres will build before it errors out instead ({1,40} raises "invalid
    // memory alloc request size", {1,60} raises 2201B "too complex"). Under the 250ms cap
    // the same statement is cancelled with SQLSTATE 57014 and the key scores no match.
    //
    // So `false` here is only reachable THROUGH the timeout — no wall-clock assertion is
    // involved, and none should be. This deliberately does not repeat the mistake the
    // 2201B test's comment documents: `^(a+)+$` against 30 `a`s returned a fast, SUCCESSFUL
    // non-match, so `false` was satisfied without the timeout ever firing. Here, deleting
    // the cap flips this assertion to `true`.
    //
    // 2000 characters is the T6-C `textAnswer` bound — the longest answer this repository
    // can ever be handed in production.
    const attemptQuestionId = await seedShortAnswerAttemptQuestion(client, {
      bankId: fixture.bankId,
      teacherId: fixture.teacherId,
      attemptId: fixture.attemptId,
      sortOrder: 24,
      pointsPossible: 1,
      matchMode: 'regex',
      keyValue: '^((a{1,30}){1,30}){1,30}\\1?$',
    });

    await client.db.transaction(async (tx) => {
      expect(await repository!.matchShortAnswer(tx, attemptQuestionId, 'a'.repeat(2000))).toBe(
        false,
      );
      // Observable recovery, exactly as in the 2201B test above: a cancelled statement
      // aborts the transaction unless the catch's ROLLBACK TO SAVEPOINT undoes it, so a
      // normal match on a different question in the SAME transaction still works.
      expect(
        await repository!.matchShortAnswer(tx, fixture!.shortAnswerAttemptQuestionId, 'Parij'),
      ).toBe(true);
    });
  }, 30_000);

  it('two invalid-regex failures back to back in ONE transaction leave NO live savepoint behind — each failure is released, not merely rolled back to', async (context) => {
    if (!dockerAvailable || !client || !repository || !fixture) {
      context.skip();
      return;
    }
    // Two DIFFERENT questions, each with an invalid regex key, matched back to back in one
    // transaction. `SAVEPOINT attempts_short_answer_match` reuses the same name every call
    // — if a failure's `ROLLBACK TO SAVEPOINT` left that savepoint still defined (Postgres
    // drops a savepoint on `RELEASE` only, never on `ROLLBACK TO`), the next call's
    // `SAVEPOINT attempts_short_answer_match` would SHADOW it rather than reuse the slot,
    // and a later `RELEASE`/`ROLLBACK TO` by that name would only ever reach the innermost
    // shadow. docs/04-DATA-MODEL.md § 7 makes the rule normative: "exactly one live
    // savepoint per KEY — released on success, rolled back to and then released on
    // failure".
    //
    // That leak is invisible in `matchShortAnswer`'s boolean (every call still resolves
    // `false` either way), so the two halves are asserted separately below: first that
    // repeated failures never throw and never wedge the transaction, then — via
    // `expectNoLiveMatchSavepoint` — that no savepoint of that name survives them at all.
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
      // Two failed keys and one successful one: all three savepoints must be gone.
      await expectNoLiveMatchSavepoint(tx);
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

  it('a whitespace-only answer against a regex key that matches the empty string scores 0 — and the SQL match, reached directly, proves it would otherwise have scored full marks', async (context) => {
    if (!dockerAvailable || !client || !repository || !markingService || !fixture) {
      context.skip();
      return;
    }
    // The end-to-end witness for the whitespace short-circuit in
    // `attempts-marking.service.ts` (docs/04-DATA-MODEL.md § 7). That short-circuit is
    // otherwise proved only against a mock, which asserts the repository is NOT called —
    // and a mock cannot show what the real SQL would have answered if it had been.
    const attemptQuestionId = await seedShortAnswerAttemptQuestion(client, {
      bankId: fixture.bankId,
      teacherId: fixture.teacherId,
      attemptId: fixture.attemptId,
      sortOrder: 25,
      pointsPossible: 3,
      matchMode: 'regex',
      keyValue: '^[0-9]*$',
    });

    await client.db.transaction(async (tx) => {
      // The counterfactual, straight at the repository: SQL `trim()` reduces "   " to "",
      // and `^[0-9]*$` matches the empty string, so the match really does say `true`. This
      // is the full-marks answer the service must never reach.
      expect(await repository!.matchShortAnswer(tx, attemptQuestionId, '   ')).toBe(true);

      // Through the real service, the same blank answer scores 0 and is not correct.
      expect(
        await markingService!.markQuestion(tx, {
          attemptQuestionId,
          questionType: 'short_answer',
          pointsPossible: 3,
          correctOptionIds: [],
          selectedOptionIds: [],
          textAnswer: '   ',
        }),
      ).toEqual({ pointsAwarded: 0, isCorrect: false });

      // The key is not inert — a genuine digits answer still earns the question's points
      // through the very same service call.
      expect(
        await markingService!.markQuestion(tx, {
          attemptQuestionId,
          questionType: 'short_answer',
          pointsPossible: 3,
          correctOptionIds: [],
          selectedOptionIds: [],
          textAnswer: '2026',
        }),
      ).toEqual({ pointsAwarded: 3, isCorrect: true });
    });
  });
});

/**
 * Asserts docs/04-DATA-MODEL.md § 7's "exactly one live savepoint per KEY — released on
 * success, rolled back to and then released on failure" directly, from OUTSIDE the
 * repository: after `matchShortAnswer` returns, no savepoint named
 * `attempts_short_answer_match` may still be defined in `tx`.
 *
 * Postgres exposes no catalogue of live savepoints, so the probe is the `RELEASE` itself.
 * Verified against Postgres 18.4:
 *   - released correctly -> `RELEASE SAVEPOINT attempts_short_answer_match` raises SQLSTATE
 *     `3B001` (invalid_savepoint_specification, "savepoint ... does not exist"), which
 *     aborts `tx` — hence the private `probe` savepoint taken first, so the caller's
 *     transaction is handed back usable.
 *   - leaked (the error path's `RELEASE` deleted, leaving `ROLLBACK TO` alone) -> the same
 *     statement SUCCEEDS, and this helper fails the test.
 *
 * A leaked outer savepoint is also destroyed by that successful `RELEASE`, taking `probe`
 * with it — which is why the leak branch reports immediately instead of trying to recover.
 */
async function expectNoLiveMatchSavepoint(tx: DbExecutor): Promise<void> {
  await tx.execute(sql`SAVEPOINT attempts_short_answer_match_probe`);
  let releaseSucceeded = false;
  try {
    await tx.execute(sql`RELEASE SAVEPOINT attempts_short_answer_match`);
    releaseSucceeded = true;
  } catch (error) {
    expect(pgCode(error)).toBe('3B001');
    await tx.execute(sql`ROLLBACK TO SAVEPOINT attempts_short_answer_match_probe`);
    await tx.execute(sql`RELEASE SAVEPOINT attempts_short_answer_match_probe`);
  }
  expect(
    releaseSucceeded,
    'a savepoint named attempts_short_answer_match is still live — a failed key was rolled back to but never released',
  ).toBe(false);
}

/** Same `error.cause.code` shape the repository's own `pgErrorCode` reads. */
function pgCode(error: unknown): string | undefined {
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause;
  return typeof cause?.code === 'string' ? cause.code : undefined;
}
