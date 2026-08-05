import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { loadInfraEnvFiles } from '../config/infra-env';
import { closeDbClient, createDbClient, type DbClient } from './client';
import { auth_user, media_assets, media_variants } from './schema';

const runLiveDb = process.env['KNOWHUB_LIVE_DB'] === '1';

const mediaTables = ['media_assets', 'media_variants'] as const;

describe.skipIf(!runLiveDb)('media tables (live Compose)', () => {
  let client: DbClient;
  const ownerIds: string[] = [];

  beforeAll(() => {
    loadInfraEnvFiles();
    const url = process.env['DATABASE_URL'];
    if (!url) {
      throw new Error('DATABASE_URL is required when KNOWHUB_LIVE_DB=1');
    }
    client = createDbClient(url);
  });

  afterEach(async () => {
    // media_assets ON DELETE CASCADE removes owned media_variants.
    while (ownerIds.length > 0) {
      const ownerId = ownerIds.pop();
      if (ownerId) {
        await client.db.delete(auth_user).where(sql`${auth_user.id} = ${ownerId}`);
      }
    }
  });

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
  });

  async function createOwner(): Promise<string> {
    const ownerId = randomUUID();
    await client.db.insert(auth_user).values({
      id: ownerId,
      name: 'Media Test Owner',
      email: `media-test-${ownerId}@example.com`,
    });
    ownerIds.push(ownerId);
    return ownerId;
  }

  it('has media_assets and media_variants tables after migrations', async () => {
    const result = await client.db.execute<{ tablename: string }>(sql`
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = 'public'
        AND tablename IN (${sql.join(
          mediaTables.map((name) => sql`${name}`),
          sql`, `,
        )})
      ORDER BY tablename
    `);

    expect(result.rows.map((row) => row.tablename).sort()).toEqual([...mediaTables].sort());
  });

  it('cascades deletes from media_assets to media_variants', async () => {
    const constraint = await client.db.execute<{ confdeltype: string }>(sql`
      SELECT confdeltype
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public'
        AND t.relname = 'media_variants'
        AND c.conname = 'media_variants_media_id_media_assets_id_fk'
    `);

    // 'c' = ON DELETE CASCADE.
    expect(constraint.rows[0]?.confdeltype).toBe('c');
  });

  it('rejects a media_assets row over the size cap', async () => {
    const ownerId = await createOwner();

    let constraint: unknown;
    try {
      await client.db.insert(media_assets).values({
        ownerId,
        objectKey: `oversized-${randomUUID()}`,
        mimeType: 'image/jpeg',
        byteSize: 16 * 1024 * 1024, // 16 MiB, over the 15 MiB size_cap
      });
    } catch (error) {
      constraint = (error as { cause?: { constraint?: string } }).cause?.constraint;
    }

    expect(constraint).toBe('size_cap');
  });

  it('rejects a duplicate (media_id, label, format) variant', async () => {
    const ownerId = await createOwner();
    const [asset] = await client.db
      .insert(media_assets)
      .values({
        ownerId,
        objectKey: `variant-source-${randomUUID()}`,
        mimeType: 'image/jpeg',
        byteSize: 1024,
      })
      .returning({ id: media_assets.id });

    if (!asset) {
      throw new Error('failed to insert media_assets fixture');
    }

    await client.db.insert(media_variants).values({
      mediaId: asset.id,
      label: 'thumb',
      format: 'webp',
      objectKey: `variant-${randomUUID()}`,
      width: 100,
      height: 100,
      byteSize: 512,
    });

    let constraint: unknown;
    try {
      await client.db.insert(media_variants).values({
        mediaId: asset.id,
        label: 'thumb',
        format: 'webp',
        objectKey: `variant-${randomUUID()}`,
        width: 100,
        height: 100,
        byteSize: 512,
      });
    } catch (error) {
      constraint = (error as { cause?: { constraint?: string } }).cause?.constraint;
    }

    expect(constraint).toBe('media_variants_media_id_label_format_unique');
  });
});
