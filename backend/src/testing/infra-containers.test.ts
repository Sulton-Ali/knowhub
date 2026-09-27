import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import {
  assertNoDevComposeServiceUrls,
  assertNotDevComposeUrl,
  assertNotDevDatabaseUrl,
  devComposeDatabaseUrl,
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from './infra-containers';

describe('assertNotDevDatabaseUrl', () => {
  it('throws for the dev Compose database URL', () => {
    expect(() => assertNotDevDatabaseUrl(devComposeDatabaseUrl)).toThrow(
      /dev Compose stack's fixed/,
    );
  });

  it('throws for the literal infra/.env.example DATABASE_URL', () => {
    expect(() =>
      assertNotDevDatabaseUrl('postgresql://knowhub:knowhub@localhost:5432/knowhub'),
    ).toThrow();
  });

  it('throws for 127.0.0.1 on the dev port (not just the hostname "localhost")', () => {
    expect(() =>
      assertNotDevDatabaseUrl('postgresql://knowhub:knowhub@127.0.0.1:5432/knowhub'),
    ).toThrow();
  });

  it('throws for an IPv6 loopback literal on the dev port', () => {
    expect(() =>
      assertNotDevDatabaseUrl('postgresql://knowhub:knowhub@[::1]:5432/knowhub'),
    ).toThrow();
  });

  it('throws regardless of the postgres:// vs postgresql:// scheme', () => {
    expect(() =>
      assertNotDevDatabaseUrl('postgres://knowhub:knowhub@localhost:5432/knowhub'),
    ).toThrow();
  });

  it('throws regardless of a query string', () => {
    expect(() =>
      assertNotDevDatabaseUrl(
        'postgresql://knowhub:knowhub@localhost:5432/knowhub?sslmode=disable',
      ),
    ).toThrow();
  });

  it('throws regardless of a trailing slash', () => {
    expect(() =>
      assertNotDevDatabaseUrl('postgresql://knowhub:knowhub@localhost:5432/knowhub/'),
    ).toThrow();
  });

  it('throws regardless of the database name', () => {
    expect(() =>
      assertNotDevDatabaseUrl('postgresql://knowhub:knowhub@localhost:5432/some_other_db'),
    ).toThrow();
  });

  it('throws regardless of credentials', () => {
    expect(() =>
      assertNotDevDatabaseUrl('postgresql://someoneelse:hunter2@localhost:5432/knowhub'),
    ).toThrow();
  });

  it('throws for a port-less Postgres URL — the client defaults to 5432, same as an explicit one', () => {
    expect(() => assertNotDevDatabaseUrl('postgres://knowhub@localhost/knowhub')).toThrow();
  });

  it("throws for 0.0.0.0 on the dev port (Postgres's own default listen_addresses)", () => {
    expect(() =>
      assertNotDevDatabaseUrl('postgresql://knowhub:knowhub@0.0.0.0:5432/knowhub'),
    ).toThrow();
  });

  it('throws for any 127.0.0.0/8 address on the dev port, not just 127.0.0.1', () => {
    expect(() =>
      assertNotDevDatabaseUrl('postgresql://knowhub:knowhub@127.5.5.5:5432/knowhub'),
    ).toThrow();
  });

  it('throws for host.docker.internal on the dev port', () => {
    expect(() =>
      assertNotDevDatabaseUrl('postgresql://knowhub:knowhub@host.docker.internal:5432/knowhub'),
    ).toThrow();
  });

  it('passes for a Testcontainers-shaped URL (loopback host, dynamic port)', () => {
    expect(() =>
      assertNotDevDatabaseUrl('postgresql://knowhub:knowhub@127.0.0.1:54321/knowhub'),
    ).not.toThrow();
  });

  it('passes for a 127.0.0.0/8 address on a dynamic port (still just a loopback container)', () => {
    expect(() =>
      assertNotDevDatabaseUrl('postgresql://knowhub:knowhub@127.5.5.5:54321/knowhub'),
    ).not.toThrow();
  });

  it('passes for a non-loopback host on the dev port (not the dev Compose stack)', () => {
    expect(() =>
      assertNotDevDatabaseUrl('postgresql://knowhub:knowhub@db.example.com:5432/knowhub'),
    ).not.toThrow();
  });

  it('passes for undefined (no DATABASE_URL set yet)', () => {
    expect(() => assertNotDevDatabaseUrl(undefined)).not.toThrow();
  });

  it('passes for an unparseable string instead of throwing on the parse itself', () => {
    expect(() => assertNotDevDatabaseUrl('not a url')).not.toThrow();
  });
});

describe('assertNotDevComposeUrl (generalised — Redis/Meilisearch/MinIO ports)', () => {
  it('throws for the dev Redis URL', () => {
    expect(() => assertNotDevComposeUrl('REDIS_URL', 'redis://localhost:6379')).toThrow();
  });

  it('throws for a port-less Redis URL — ioredis defaults to 6379, same as an explicit one', () => {
    expect(() => assertNotDevComposeUrl('REDIS_URL', 'redis://localhost')).toThrow();
  });

  it('throws for the dev Meilisearch URL', () => {
    expect(() => assertNotDevComposeUrl('MEILI_URL', 'http://localhost:7700')).toThrow();
  });

  it('throws for the dev MinIO (S3_ENDPOINT) URL', () => {
    expect(() => assertNotDevComposeUrl('S3_ENDPOINT', 'http://localhost:9000')).toThrow();
  });

  it('passes for an unrecognised env key', () => {
    expect(() => assertNotDevComposeUrl('SOME_OTHER_URL', 'http://localhost:9000')).not.toThrow();
  });

  it('passes for a port-less http URL against MEILI_URL — default port 80 is not 7700', () => {
    expect(() => assertNotDevComposeUrl('MEILI_URL', 'http://localhost')).not.toThrow();
  });
});

describe('assertNoDevComposeServiceUrls', () => {
  it('throws when any known key in the env object is a dev Compose URL', () => {
    expect(() =>
      assertNoDevComposeServiceUrls({
        DATABASE_URL: 'postgresql://knowhub:knowhub@127.0.0.1:54321/knowhub',
        REDIS_URL: 'redis://localhost:6379',
      }),
    ).toThrow();
  });

  it('passes when every known key is a Testcontainers-shaped URL', () => {
    expect(() =>
      assertNoDevComposeServiceUrls({
        DATABASE_URL: 'postgresql://knowhub:knowhub@127.0.0.1:54321/knowhub',
        REDIS_URL: 'redis://127.0.0.1:54322/',
        MEILI_URL: 'http://127.0.0.1:54323',
        S3_ENDPOINT: 'http://127.0.0.1:54324',
        UNRELATED_KEY: 42,
      }),
    ).not.toThrow();
  });
});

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
