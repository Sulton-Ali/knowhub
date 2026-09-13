import { eq } from 'drizzle-orm';

import { loadInfraEnvFiles } from '../config/infra-env';
import { closeDbClient, createDbClient, type DbClient } from './client';
import { auth_user } from './schema/auth.schema';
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

const SENTINEL_EMAIL = 'student@knowhub.local';

/**
 * Whole-script idempotency guard (`docs/07-DEVOPS.md` § Local development,
 * `AGENTS.md` hard rule #2's sibling for seed scripts: no schema DDL is ever at stake
 * here, but a re-run must still be safe). One sentinel check, not a per-row check in
 * every sub-file below: `student@knowhub.local` only ever exists once this whole demo
 * seed has already completed a run, so a second invocation returns immediately and
 * writes nothing — every table's row count is therefore byte-identical after a second
 * run, which is what `seed-demo.integration.test.ts` asserts. This is the same "check
 * once at the top, skip the whole body" shape `seed-search-corpus.ts`
 * (`corpusAlreadySeeded`) and `seed-assessment.ts` (`assessmentDemoAlreadySeeded`)
 * already use, just scoped to the whole demo script rather than one table.
 */
async function demoAlreadySeeded(client: DbClient): Promise<boolean> {
  const [row] = await client.db
    .select({ id: auth_user.id })
    .from(auth_user)
    .where(eq(auth_user.email, SENTINEL_EMAIL))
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
  await seedDemoModeration(client, accounts, content.items, library);
  await seedDemoTeacherApplications(client, accounts);

  const tests = await seedDemoTests(client, accounts, categories);
  await seedDemoPaths(client, accounts, categories, content.items, tests);
  await seedDemoAttempts(client, accounts, tests, leaderboardFillerIds);
  await seedDemoNotifications(client, accounts, tests);
}

async function main(): Promise<void> {
  loadInfraEnvFiles();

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
