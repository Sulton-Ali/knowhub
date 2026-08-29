import { describe, expect, it, vi } from 'vitest';

import { StringChunk, type SQL } from 'drizzle-orm';

import type { DbClient } from '../db/client';
import { LeaderboardMaterialiseRepository } from './leaderboard-materialise.repository';

/**
 * `LeaderboardMaterialiseRepository.materialise` against a MOCKED `dbClient` — the real
 * SQL (attribution, periods, `RANK()`) is proven against Postgres in
 * `leaderboard-materialise.repository.integration.test.ts`; this file only pins the
 * overlap guard (2026-08-29 review, MINOR-3): the advisory lock statement is issued, and
 * issued BEFORE the `DELETE`, without needing a real two-transaction race (which would be
 * timing-dependent and a poor mutation-testing target — see
 * `docs/08-AI-WORKFLOW.md` cautions on flaky pins).
 */
describe('LeaderboardMaterialiseRepository — advisory lock', () => {
  // `sql\`…\`` template literals store their literal text as `StringChunk`s (each holding
  // a `value: string[]`), not plain strings — see `drizzle-orm/sql/sql.d.ts`.
  function sqlText(query: SQL): string {
    return query.queryChunks
      .filter((chunk): chunk is StringChunk => chunk instanceof StringChunk)
      .flatMap((chunk) => chunk.value)
      .join('');
  }

  it('takes the transaction-scoped advisory lock before the DELETE+INSERT swap', async () => {
    const executeCalls: SQL[] = [];
    type FakeTx = { execute: (query: SQL) => Promise<{ rowCount: number }> };
    const tx: FakeTx = {
      execute: vi.fn(async (query: SQL) => {
        executeCalls.push(query);
        return { rowCount: 0 };
      }),
    };
    const dbClient = {
      db: {
        transaction: async (callback: (tx: FakeTx) => Promise<unknown>) => callback(tx),
      },
    } as unknown as DbClient;

    const repository = new LeaderboardMaterialiseRepository(dbClient);
    await repository.materialise(new Date('2026-08-17T00:00:00.000Z'));

    expect(tx.execute).toHaveBeenCalledTimes(3); // lock, DELETE, INSERT
    const [lockCall, deleteCall, insertCall] = executeCalls;
    expect(sqlText(lockCall!)).toContain('pg_advisory_xact_lock');
    expect(sqlText(deleteCall!)).toContain('DELETE FROM leaderboard_entries');
    expect(sqlText(insertCall!)).toContain('INSERT INTO leaderboard_entries');
  });
});
