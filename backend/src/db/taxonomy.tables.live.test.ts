import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadInfraEnvFiles } from '../config/infra-env';
import { closeDbClient, createDbClient, type DbClient } from './client';
import { seedDatabase } from './seed';

const runLiveDb = process.env['KNOWHUB_LIVE_DB'] === '1';

const taxonomyTables = ['categories', 'category_translations', 'tags', 'tag_translations'] as const;

describe.skipIf(!runLiveDb)('taxonomy tables (live Compose)', () => {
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

  it('has Phase 2 taxonomy tables after migrations', async () => {
    const result = await client.db.execute<{ tablename: string }>(sql`
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = 'public'
        AND tablename IN (${sql.join(
          taxonomyTables.map((name) => sql`${name}`),
          sql`, `,
        )})
      ORDER BY tablename
    `);

    expect(result.rows.map((row) => row.tablename).sort()).toEqual([...taxonomyTables].sort());
  });

  it('has categories max_depth check constraint', async () => {
    const result = await client.db.execute<{ conname: string }>(sql`
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public'
        AND t.relname = 'categories'
        AND c.conname = 'max_depth'
    `);
    expect(result.rows).toHaveLength(1);
  });

  it('rejects a category with depth = 3', async () => {
    let error: unknown;
    try {
      await client.db.execute(sql`
        INSERT INTO categories (slug, depth) VALUES ('depth-3-should-fail', 3)
      `);
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(Error);
    const cause = (error as { cause?: { message?: string } }).cause;
    expect(cause?.message ?? (error as Error).message).toContain('max_depth');
  });

  it('accepts a category with depth = 2', async () => {
    const inserted = await client.db.execute<{ id: string }>(sql`
      INSERT INTO categories (slug, depth) VALUES ('depth-2-should-pass', 2) RETURNING id
    `);
    expect(inserted.rows).toHaveLength(1);

    const id = inserted.rows[0]?.id;
    await client.db.execute(sql`DELETE FROM categories WHERE id = ${id}`);
  });

  it('seeds one active category with uz/ru/en translations', async () => {
    await seedDatabase(client);

    const result = await client.db.execute<{ locale: string; name: string }>(sql`
      SELECT ct.locale, ct.name
      FROM categories c
      JOIN category_translations ct ON ct.category_id = c.id
      WHERE c.is_active = true
      ORDER BY ct.locale::text
    `);

    expect(result.rows.map((row) => row.locale).sort()).toEqual(['en', 'ru', 'uz']);
    for (const row of result.rows) {
      expect(row.name.length).toBeGreaterThan(0);
    }
  });
});
