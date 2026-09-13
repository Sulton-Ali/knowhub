import { and, eq } from 'drizzle-orm';

import { loadInfraEnvFiles } from '../config/infra-env';
import { closeDbClient, createDbClient, type DbClient } from './client';
import { auth_user } from './schema/auth.schema';
import { notifications } from './schema/notifications.schema';
import {
  ensureDemoTeacherProfiles,
  seedDemoAccounts,
  seedDemoLeaderboardFillers,
} from './seed-demo-accounts';
import { seedDemoAttempts } from './seed-demo-attempts';
import { seedDemoContent } from './seed-demo-content';
import { seedDemoLibrary } from './seed-demo-library';
import { seedDemoModeration } from './seed-demo-moderation';
import { seedDemoNotifications } from './seed-demo-notifications';
import { seedDemoPaths } from './seed-demo-paths';
import { seedDemoCategories, seedDemoTags } from './seed-demo-taxonomy';
import { seedDemoTeacherApplications } from './seed-demo-teacher-applications';
import { seedDemoTests } from './seed-demo-tests';

const SENTINEL_EMAIL = 'rejected@knowhub.local';
const SENTINEL_NOTIFICATION_TYPE = 'application.rejected';

/**
 * Whole-script idempotency guard (`docs/07-DEVOPS.md` § Local development). One sentinel
 * check, not a per-row check in every sub-file below — the same "check once at the top,
 * skip the whole body" shape `seed-search-corpus.ts` (`corpusAlreadySeeded`) and
 * `seed-assessment.ts` (`assessmentDemoAlreadySeeded`) already use, just scoped to the
 * whole demo script rather than one table.
 *
 * The sentinel is `rejected@knowhub.local`'s `application.rejected` notification — the
 * VERY LAST row `seedDemoDatabase` writes (`seed-demo-notifications.ts`'s own header
 * repeats this constraint at the write site), not an early one. An early sentinel (a
 * prior version of this file used `student@knowhub.local`'s existence, created near the
 * start of the run) is unsound in both directions: a crash AFTER it but before the run
 * finishes leaves a silently incomplete database that a second run would skip entirely
 * (the sentinel already reads `true`); a crash before ANY sentinel exists yet still
 * leaves whatever partial rows the crashed run managed to write, and — because none of
 * this script's inserts are individually idempotent by natural key — a naive retry from
 * scratch can collide with them (e.g. `content_translations`' `UNIQUE (locale, slug)`).
 * Moving the sentinel to the last write only fixes the FIRST failure mode: it guarantees
 * "sentinel present" means "the run truly finished," so a completed run is safely
 * skippable forever after. It does not make a crash MID-run safe to retry — recovering
 * from that requires restoring the database from a fresh `db:migrate` before re-seeding,
 * which is exactly what `docs/07-DEVOPS.md`'s demo-data section now says.
 */
async function demoAlreadySeeded(client: DbClient): Promise<boolean> {
  const [row] = await client.db
    .select({ id: notifications.id })
    .from(notifications)
    .innerJoin(auth_user, eq(auth_user.id, notifications.userId))
    .where(
      and(eq(auth_user.email, SENTINEL_EMAIL), eq(notifications.type, SENTINEL_NOTIFICATION_TYPE)),
    )
    .limit(1);
  return row !== undefined;
}

/**
 * The full demo dataset (owner request, 2026-09-13): nine named accounts covering every
 * role, plus enough content/library/assessment/engagement data to exercise every admin
 * and public flow. Assumes `db:seed` already ran — reuses its default category, badge
 * catalogue and system certificate template rather than reseeding them.
 */
export async function seedDemoDatabase(client: DbClient): Promise<void> {
  if (await demoAlreadySeeded(client)) {
    return;
  }

  const accounts = await seedDemoAccounts(client);
  await ensureDemoTeacherProfiles(client, accounts);
  const leaderboardFillerIds = await seedDemoLeaderboardFillers(client);

  const categories = await seedDemoCategories(client);
  const tags = await seedDemoTags(client);

  const content = await seedDemoContent(client, accounts, categories, tags);
  const library = await seedDemoLibrary(client, accounts, categories);
  const moderation = await seedDemoModeration(client, accounts, content.items, library);
  const applications = await seedDemoTeacherApplications(client, accounts);

  const tests = await seedDemoTests(client, accounts, categories);
  await seedDemoPaths(client, accounts, categories, content.items, tests);
  await seedDemoAttempts(client, accounts, tests, leaderboardFillerIds);

  // MUST stay the last call — its own last write is this whole function's completion
  // sentinel (`demoAlreadySeeded` above).
  await seedDemoNotifications(client, accounts, moderation, applications);
}

async function main(): Promise<void> {
  loadInfraEnvFiles();

  // A super_admin account with a published, documented password (`DEMO_PASSWORD` in
  // `seed-demo-accounts.ts`) must never be created against a real database. This check is
  // in `main()` only — `seedDemoDatabase` itself stays callable from
  // `seed-demo.integration.test.ts`, which runs against an ephemeral Testcontainers
  // Postgres with no `NODE_ENV` set to `production`.
  if (process.env['NODE_ENV'] === 'production') {
    console.error(
      'seed-demo: refusing to run with NODE_ENV=production — this creates a super_admin ' +
        'account with a published, documented password.',
    );
    process.exit(1);
  }

  const url = process.env['DATABASE_URL'];
  if (!url) {
    throw new Error('DATABASE_URL is required to run seeds');
  }

  const client = createDbClient(url);

  try {
    await seedDemoDatabase(client);
  } finally {
    await closeDbClient(client);
  }
}

// Only when `pnpm --filter backend db:seed:demo` runs this file directly — not when
// tests import `seedDemoDatabase`.
if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
