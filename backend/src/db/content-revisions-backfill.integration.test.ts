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
 * Opus review round 3 (2026-08-30), findings 1 (CRITICAL) and 2 (MAJOR), plus round 4
 * (2026-08-30), the item-aware-fallback MAJOR fix. Proves the REAL `0023`/`0024`
 * migration files — not a hand-copied SQL snippet — against a database seeded with five
 * scenarios covering every branch of the backfill:
 *
 *   1. Pre-0022 published item — ONE revision, NO `moderation_reviews` row at all
 *      (`moderation_reviews` was itself created by migration `0022`, so a decision made
 *      before it existed has no review row). Round 3's version fell through to the
 *      blanket "rejected" fallback here, falsifying a real publish as a rejection —
 *      round 4's fix.
 *   2. Reject -> resubmit — rev 1 stale-`in_review` with a recorded `rejected` decision,
 *      rev 2 the genuine still-pending resubmission. Round 2's version left BOTH rows
 *      `in_review` here (the CRITICAL bug `0024`'s index build failure reproduced live).
 *   3. Multi-revision published, both decisions recorded — rev 1's real `rejected`
 *      history must survive even though the item is now `published` from rev 2.
 *   4. Genuinely pending first submission — one revision, no decision, item `in_review`.
 *      Must stay untouched.
 *   5. Below-max undecided edge case — item `published` from a LATER, decided revision;
 *      an EARLIER revision has no decision recorded. Must stay `rejected` — the
 *      item-aware fallback (case 1's fix) applies ONLY to the item's top revision, never
 *      to a superseded one.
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

  it('backfills all five scenarios correctly, and the one-pending index then builds', async (context) => {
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

    // Scenario 1: pre-0022 published item — ONE revision, NO moderation_reviews row.
    // Must become 'published', not fall through to the blanket 'rejected' fallback.
    const [item1] = await client.db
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
    if (!item1) {
      throw new Error('failed to insert content_items fixture (1)');
    }
    await client.db.insert(content_revisions).values({
      contentId: item1.id,
      revisionNo: 1,
      snapshot: {},
      status: 'in_review',
      createdBy: authorId,
    });

    // Scenario 2: submit -> reject -> edit -> resubmit. Rev 1 is stale-in_review (never
    // updated by the pre-branch reject); rev 2 is the genuine, still-pending resubmission.
    // The item itself is back at `in_review` too — the exact shape the old backfill missed.
    const [item2] = await client.db
      .insert(content_items)
      .values({
        type: 'post',
        authorId,
        categoryId: category.id,
        originalLocale: 'uz',
        status: 'in_review',
      })
      .returning({ id: content_items.id });
    if (!item2) {
      throw new Error('failed to insert content_items fixture (2)');
    }
    await client.db.insert(content_revisions).values([
      {
        contentId: item2.id,
        revisionNo: 1,
        snapshot: {},
        status: 'in_review',
        createdBy: authorId,
      },
      {
        contentId: item2.id,
        revisionNo: 2,
        snapshot: {},
        status: 'in_review',
        createdBy: authorId,
      },
    ]);
    await client.db.insert(moderation_reviews).values({
      targetType: 'content',
      targetId: item2.id,
      revisionNo: 1,
      reviewerId: moderatorId,
      decision: 'rejected',
      reason: 'Needs more detail before this can go live',
    });

    // Scenario 3: two revisions, item now published from rev 2 — rev 1's real history
    // (rejected) must survive, never become 'published' just because the item now is.
    const [item3] = await client.db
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
    if (!item3) {
      throw new Error('failed to insert content_items fixture (3)');
    }
    await client.db.insert(content_revisions).values([
      {
        contentId: item3.id,
        revisionNo: 1,
        snapshot: {},
        status: 'in_review',
        createdBy: authorId,
      },
      {
        contentId: item3.id,
        revisionNo: 2,
        snapshot: {},
        status: 'in_review',
        createdBy: authorId,
      },
    ]);
    await client.db.insert(moderation_reviews).values([
      {
        targetType: 'content',
        targetId: item3.id,
        revisionNo: 1,
        reviewerId: moderatorId,
        decision: 'rejected',
        reason: 'First pass needs work before publishing',
      },
      {
        targetType: 'content',
        targetId: item3.id,
        revisionNo: 2,
        reviewerId: moderatorId,
        decision: 'approved',
        reason: null,
      },
    ]);

    // Scenario 4: genuinely pending first submission — one revision, no decision, item
    // in_review. Must stay untouched.
    const [item4] = await client.db
      .insert(content_items)
      .values({
        type: 'post',
        authorId,
        categoryId: category.id,
        originalLocale: 'uz',
        status: 'in_review',
      })
      .returning({ id: content_items.id });
    if (!item4) {
      throw new Error('failed to insert content_items fixture (4)');
    }
    await client.db.insert(content_revisions).values({
      contentId: item4.id,
      revisionNo: 1,
      snapshot: {},
      status: 'in_review',
      createdBy: authorId,
    });

    // Scenario 5: below-max undecided edge case — item published from a LATER, decided
    // revision (rev 2); rev 1 has no decision recorded at all (anomaly). Rev 1 must stay
    // 'rejected' — the item-aware fallback (scenario 1's fix) applies ONLY to the item's
    // own top revision, never to a superseded one.
    const [item5] = await client.db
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
    if (!item5) {
      throw new Error('failed to insert content_items fixture (5)');
    }
    await client.db.insert(content_revisions).values([
      {
        contentId: item5.id,
        revisionNo: 1,
        snapshot: {},
        status: 'in_review',
        createdBy: authorId,
      },
      {
        contentId: item5.id,
        revisionNo: 2,
        snapshot: {},
        status: 'in_review',
        createdBy: authorId,
      },
    ]);
    await client.db.insert(moderation_reviews).values({
      targetType: 'content',
      targetId: item5.id,
      revisionNo: 2,
      reviewerId: moderatorId,
      decision: 'approved',
      reason: null,
    });

    // Apply the REAL, full migrations folder — runs 0023 (backfill) then 0024 (the
    // partial unique index) against the pre-branch data seeded above. If any fix above
    // is still wrong, this throws — the index build fails with a duplicate-key error
    // exactly like a real production deploy would.
    await migrate(client.db, { migrationsFolder: REAL_MIGRATIONS_DIR });

    const revisionsOf = async (contentId: string) =>
      client.db.select().from(content_revisions).where(eq(content_revisions.contentId, contentId));

    const revisions1 = await revisionsOf(item1.id);
    expect(revisions1.find((row) => row.revisionNo === 1)?.status).toBe('published');

    const revisions2 = await revisionsOf(item2.id);
    expect(revisions2.find((row) => row.revisionNo === 1)?.status).toBe('rejected');
    expect(revisions2.find((row) => row.revisionNo === 2)?.status).toBe('in_review');

    const revisions3 = await revisionsOf(item3.id);
    expect(revisions3.find((row) => row.revisionNo === 1)?.status).toBe('rejected');
    expect(revisions3.find((row) => row.revisionNo === 2)?.status).toBe('published');

    const revisions4 = await revisionsOf(item4.id);
    expect(revisions4.find((row) => row.revisionNo === 1)?.status).toBe('in_review');

    const revisions5 = await revisionsOf(item5.id);
    expect(revisions5.find((row) => row.revisionNo === 1)?.status).toBe('rejected');
    expect(revisions5.find((row) => row.revisionNo === 2)?.status).toBe('published');

    const indexResult = await client.db.execute<{ indexname: string }>(sql`
      SELECT indexname FROM pg_indexes WHERE indexname = 'content_revisions_one_pending_idx'
    `);
    expect(indexResult.rows).toHaveLength(1);
  });
});
