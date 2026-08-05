import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from './infra-containers';

describe('startInfraTestContainers (Postgres extensions)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    client = createDbClient(infra.env.DATABASE_URL);
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  it('runs infra/postgres/init.sql before any migration', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const extensions = await client.db.execute<{ extname: string }>(sql`
      SELECT extname FROM pg_extension
      WHERE extname IN ('pgcrypto', 'citext', 'pg_trgm', 'unaccent')
      ORDER BY extname
    `);
    expect(extensions.rows.map((row) => row.extname)).toEqual([
      'citext',
      'pg_trgm',
      'pgcrypto',
      'unaccent',
    ]);

    const unaccented = await client.db.execute<{ kh_unaccent: string }>(
      sql`SELECT kh_unaccent('Oʻzbek') AS kh_unaccent`,
    );
    expect(unaccented.rows[0]?.kh_unaccent).toBeTruthy();
  });

  it('creates kh_unaccent as IMMUTABLE (required for a generated column)', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const proc = await client.db.execute<{ provolatile: string }>(sql`
      SELECT provolatile FROM pg_proc WHERE proname = 'kh_unaccent'
    `);
    expect(proc.rows).toHaveLength(1);
    expect(proc.rows[0]?.provolatile).toBe('i');
  });
});
