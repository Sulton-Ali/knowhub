import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadInfraEnvFiles } from '../config/infra-env';
import { closeDbClient, createDbClient, type DbClient } from './client';

const runLiveDb = process.env['KNOWHUB_LIVE_DB'] === '1';

const identityTables = [
  'media_assets',
  'user_profiles',
  'user_roles',
  'teacher_profiles',
  'teacher_applications',
  'audit_log',
] as const;

describe.skipIf(!runLiveDb)('identity tables (live Compose)', () => {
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

  it('has Phase 1 identity tables after migrations', async () => {
    const result = await client.db.execute<{ tablename: string }>(sql`
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = 'public'
        AND tablename IN (${sql.join(
          identityTables.map((name) => sql`${name}`),
          sql`, `,
        )})
      ORDER BY tablename
    `);

    expect(result.rows.map((row) => row.tablename).sort()).toEqual([...identityTables].sort());
  });

  it('has audit_log bigserial primary key and named indexes', async () => {
    const idColumn = await client.db.execute<{ data_type: string }>(sql`
      SELECT data_type
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'audit_log'
        AND column_name = 'id'
    `);
    expect(idColumn.rows[0]?.data_type).toBe('bigint');

    const indexes = await client.db.execute<{ indexname: string }>(sql`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND indexname IN (
          'audit_log_target',
          'audit_log_actor',
          'one_pending_application'
        )
      ORDER BY indexname
    `);
    expect(indexes.rows.map((row) => row.indexname)).toEqual([
      'audit_log_actor',
      'audit_log_target',
      'one_pending_application',
    ]);
  });

  it('enforces one pending teacher application per user (partial unique index)', async () => {
    const partial = await client.db.execute<{ indexdef: string }>(sql`
      SELECT indexdef
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND indexname = 'one_pending_application'
    `);
    expect(partial.rows[0]?.indexdef).toContain('WHERE');
    expect(partial.rows[0]?.indexdef).toContain('pending');
  });

  it('has user_profiles date-of-birth check constraint', async () => {
    const result = await client.db.execute<{ conname: string }>(sql`
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public'
        AND t.relname = 'user_profiles'
        AND c.conname = 'dob_is_past'
    `);
    expect(result.rows).toHaveLength(1);
  });

  it('has media_assets size_cap check constraint', async () => {
    const result = await client.db.execute<{ conname: string }>(sql`
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public'
        AND t.relname = 'media_assets'
        AND c.conname = 'size_cap'
    `);
    expect(result.rows).toHaveLength(1);
  });
});
