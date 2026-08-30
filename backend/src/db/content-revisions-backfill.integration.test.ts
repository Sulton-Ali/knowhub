import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient, type DbClient } from './client';
import {
  auth_user,
  categories,
  content_items,
  content_revisions,
  moderation_reviews,
} from './schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';

const REAL_MIGRATIONS_DIR = path.join(__dirname, '../../drizzle');
const BACKFILL_TAG = '0023_backfill_stale_pending_content_revisions';

type JournalEntry = {
  idx: number;
  version: string;
  when: number;
  tag: string;
  breakpoints: boolean;
};
type Journal = { version: string; dialect: string; entries: JournalEntry[] };

/**
 * A scratch migrations folder containing every migration STRICTLY BEFORE the backfill
 * (`0023`) — lets a fresh database be seeded in the exact PRE-BRANCH shape `0023`/`0024`
 * were written to fix, before either has ever run (no `content_revisions_one_pending_idx`
 * yet, so two `in_review` rows for the same `content_id` are still insertable — matching
 * real pre-branch data where a reject never touched `content_revisions.status`).
 *
 * drizzle-orm's RUNTIME migrator only reads `meta/_journal.json` and each `{tag}.sql` file
 * (verified against the installed 0.45.2 source, `drizzle-orm/migrator.js`'s
 * `readMigrationFiles` — no snapshot JSON needed; those are `drizzle-kit generate`'s own
 * diffing artifacts), so this only has to copy those two kinds of file.
 */
function buildPreBackfillMigrationsDir(): string {
  const journal = JSON.parse(
    fs.readFileSync(path.join(REAL_MIGRATIONS_DIR, 'meta', '_journal.json'), 'utf8'),
  ) as Journal;
  const backfillIndex = journal.entries.findIndex((entry) => entry.tag === BACKFILL_TAG);
  if (backfillIndex === -1) {
    throw new Error(`journal entry not found: ${BACKFILL_TAG}`);
  }
  const priorEntries = journal.entries.slice(0, backfillIndex);

  const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kh-pre-backfill-migrations-'));
  fs.mkdirSync(path.join(scratchDir, 'meta'));
  fs.writeFileSync(
    path.join(scratchDir, 'meta', '_journal.json'),
    JSON.stringify({ ...journal, entries: priorEntries }),
  );
  for (const entry of priorEntries) {
    fs.copyFileSync(
      path.join(REAL_MIGRATIONS_DIR, `${entry.tag}.sql`),
      path.join(scratchDir, `${entry.tag}.sql`),
    );
  }
  return scratchDir;
}

/**
 * Opus review round 3 (2026-08-30), findings 1 (CRITICAL) and 2 (MAJOR). Proves the
 * REAL `0023`/`0024` migration files — not a hand-copied SQL snippet — against a
 * database seeded in the exact pre-branch shape that broke the previous version of
 * `0023`: a reject-then-resubmit item left its FIRST revision still `in_review` forever
 * (pre-branch code never updated `content_revisions.status` on reject) while the item
 * itself sat at `in_review` again from the resubmission, so the old
 * `ci.status <> 'in_review'` predicate skipped BOTH rows — `0024`'s partial unique index
 * then failed to build ("Key (content_id) is duplicated"), aborting a production deploy
 * mid-migration.
 */
describe('content_revisions backfill (0023) + one-pending index (0024) — Testcontainers', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    Object.assign(process.env, validEnvFixture, infra.env);
    client = createDbClient(process.env['DATABASE_URL']!);

    const preBackfillDir = buildPreBackfillMigrationsDir();
    await migrate(client.db, { migrationsFolder: preBackfillDir });
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  it('backfills a reject-then-resubmit item and a rejected-then-published item correctly, and the one-pending index then builds', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const authorId = randomUUID();
    const moderatorId = randomUUID();
    await client.db.insert(auth_user).values([
      { id: authorId, name: 'Backfill Author', email: `backfill-author-${authorId}@example.com` },
      { id: moderatorId, name: 'Backfill Mod', email: `backfill-mod-${moderatorId}@example.com` },
    ]);
    const [category] = await client.db
      .insert(categories)
      .values({ slug: `backfill-cat-${randomUUID()}` })
      .returning({ id: categories.id });
    if (!category) {
      throw new Error('failed to insert category fixture');
    }

    // Scenario A: submit -> reject -> edit -> resubmit. Rev 1 is stale-in_review (never
    // updated by the pre-branch reject); rev 2 is the genuine, still-pending resubmission.
    // The item itself is back at `in_review` too — the exact shape the old backfill missed.
    const [itemA] = await client.db
      .insert(content_items)
      .values({
        type: 'post',
        authorId,
        categoryId: category.id,
        originalLocale: 'uz',
        status: 'in_review',
      })
      .returning({ id: content_items.id });
    if (!itemA) {
      throw new Error('failed to insert content_items fixture (A)');
    }
    await client.db.insert(content_revisions).values([
      {
        contentId: itemA.id,
        revisionNo: 1,
        snapshot: {},
        status: 'in_review',
        createdBy: authorId,
      },
      {
        contentId: itemA.id,
        revisionNo: 2,
        snapshot: {},
        status: 'in_review',
        createdBy: authorId,
      },
    ]);
    await client.db.insert(moderation_reviews).values({
      targetType: 'content',
      targetId: itemA.id,
      revisionNo: 1,
      reviewerId: moderatorId,
      decision: 'rejected',
      reason: 'Needs more detail before this can go live',
    });

    // Scenario B: two revisions, item now published from rev 2 — rev 1's real history
    // (rejected) must survive, never become 'published' just because the item now is.
    const [itemB] = await client.db
      .insert(content_items)
      .values({
        type: 'post',
        authorId,
        categoryId: category.id,
        originalLocale: 'uz',
        status: 'published',
        publishedAt: new Date(),
      })
      .returning({ id: content_items.id });
    if (!itemB) {
      throw new Error('failed to insert content_items fixture (B)');
    }
    await client.db.insert(content_revisions).values([
      {
        contentId: itemB.id,
        revisionNo: 1,
        snapshot: {},
        status: 'in_review',
        createdBy: authorId,
      },
      {
        contentId: itemB.id,
        revisionNo: 2,
        snapshot: {},
        status: 'in_review',
        createdBy: authorId,
      },
    ]);
    await client.db.insert(moderation_reviews).values([
      {
        targetType: 'content',
        targetId: itemB.id,
        revisionNo: 1,
        reviewerId: moderatorId,
        decision: 'rejected',
        reason: 'First pass needs work before publishing',
      },
      {
        targetType: 'content',
        targetId: itemB.id,
        revisionNo: 2,
        reviewerId: moderatorId,
        decision: 'approved',
        reason: null,
      },
    ]);

    // Apply the REAL, full migrations folder — runs 0023 (backfill) then 0024 (the
    // partial unique index) against the pre-branch data seeded above. If either fix is
    // still wrong, this throws — the index build fails with a duplicate-key error
    // exactly like a real production deploy would.
    await migrate(client.db, { migrationsFolder: REAL_MIGRATIONS_DIR });

    const revisionsA = await client.db
      .select()
      .from(content_revisions)
      .where(eq(content_revisions.contentId, itemA.id));
    expect(revisionsA.find((row) => row.revisionNo === 1)?.status).toBe('rejected');
    expect(revisionsA.find((row) => row.revisionNo === 2)?.status).toBe('in_review');

    const revisionsB = await client.db
      .select()
      .from(content_revisions)
      .where(eq(content_revisions.contentId, itemB.id));
    expect(revisionsB.find((row) => row.revisionNo === 1)?.status).toBe('rejected');
    expect(revisionsB.find((row) => row.revisionNo === 2)?.status).toBe('published');

    const indexResult = await client.db.execute<{ indexname: string }>(sql`
      SELECT indexname FROM pg_indexes WHERE indexname = 'content_revisions_one_pending_idx'
    `);
    expect(indexResult.rows).toHaveLength(1);
  });
});
