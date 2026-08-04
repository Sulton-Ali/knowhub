import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadInfraEnvFiles } from '../config/infra-env';
import { closeDbClient, createDbClient, type DbClient } from './client';

const runLiveDb = process.env['KNOWHUB_LIVE_DB'] === '1';

describe.skipIf(!runLiveDb)('PostgreSQL enums (live Compose)', () => {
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

  it('creates all KnowHub enum types in Postgres', async () => {
    const result = await client.db.execute<{ typname: string }>(sql`
      SELECT t.typname
      FROM pg_type t
      JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = 'public'
        AND t.typtype = 'e'
        AND t.typname IN (
          'locale_code',
          'user_role',
          'account_status',
          'verification_status',
          'content_type',
          'content_status',
          'video_provider',
          'library_item_type',
          'media_status',
          'question_type',
          'difficulty',
          'attempt_status',
          'answer_reveal',
          'badge_kind',
          'point_source',
          'path_item_type',
          'moderation_decision',
          'report_status',
          'access_level',
          'entitlement_source',
          'search_entity',
          'search_op'
        )
      ORDER BY t.typname
    `);

    expect(result.rows.length).toBe(22);
  });
});
