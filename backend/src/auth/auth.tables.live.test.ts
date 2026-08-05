import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadInfraEnvFiles } from '../config/infra-env';
import { closeDbClient, createDbClient, type DbClient } from '../db/client';

const runLiveDb = process.env['KNOWHUB_LIVE_DB'] === '1';

const authTables = ['auth_user', 'auth_session', 'auth_account', 'auth_verification'] as const;

describe.skipIf(!runLiveDb)('auth_* tables (live Compose)', () => {
  let client: DbClient;

  beforeAll(() => {
    loadInfraEnvFiles();
    const url = process.env['DATABASE_URL'];
    if (!url) {
      throw new Error('DATABASE_URL is required when KNOWHUB_LIVE_DB=1');
    }
    client = createDbClient(url);
  });

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
  });

  it('has better-auth tables after migrations', async () => {
    const result = await client.db.execute<{ tablename: string }>(sql`
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = 'public'
        AND tablename IN (${sql.join(
          authTables.map((name) => sql`${name}`),
          sql`, `,
        )})
      ORDER BY tablename
    `);

    expect(result.rows.map((row) => row.tablename)).toEqual([...authTables].sort());
  });
});
