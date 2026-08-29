import path from 'node:path';

import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDbClient, createDbClient, type DbClient } from './client';
import { badges, badge_translations } from './schema';
import { seedBadges } from './seed-badges';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';

const MIGRATIONS_FOLDER = path.join(__dirname, '../../drizzle');

/** The MVP badge catalogue's seven slugs (docs/06-ROADMAP.md Phase 6). */
const EXPECTED_SLUGS = [
  'first-pass',
  'five-passed',
  'twenty-five-passed',
  'hundred-points',
  'thousand-points',
  'perfect-score',
  'teachers-choice',
];

describe('seedBadges (Testcontainers)', () => {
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
    await migrate(client.db, { migrationsFolder: MIGRATIONS_FOLDER });
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  it('running seedBadges twice yields exactly one row per slug, and one translation row per (badge, locale)', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    await seedBadges(client);
    await seedBadges(client); // idempotent re-run

    for (const slug of EXPECTED_SLUGS) {
      const rows = await client.db.select().from(badges).where(eq(badges.slug, slug));
      expect(rows, `exactly one badges row for slug ${slug}`).toHaveLength(1);

      const translationRows = await client.db
        .select()
        .from(badge_translations)
        .where(eq(badge_translations.badgeId, rows[0]!.id));
      expect(translationRows, `exactly 3 translations for ${slug}`).toHaveLength(3);
      const locales = translationRows.map((row) => row.locale).sort();
      expect(locales).toEqual(['en', 'ru', 'uz']);
    }

    // The one manual badge in the MVP set has no rule and no points reward.
    const [teachersChoice] = await client.db
      .select()
      .from(badges)
      .where(eq(badges.slug, 'teachers-choice'));
    expect(teachersChoice?.kind).toBe('manual');
    expect(teachersChoice?.rule).toBeNull();
    expect(teachersChoice?.pointsReward).toBe(0);

    // first-pass's English name matches docs/05-API.md's submit example
    // (`newBadges: [{ slug: 'first-pass', name: 'First Pass' }]`) verbatim.
    const [firstPass] = await client.db.select().from(badges).where(eq(badges.slug, 'first-pass'));
    const firstPassTranslations = await client.db
      .select()
      .from(badge_translations)
      .where(eq(badge_translations.badgeId, firstPass!.id));
    const firstPassEn = firstPassTranslations.find((row) => row.locale === 'en');
    expect(firstPassEn?.name).toBe('First Pass');
  });

  it('re-seeding after an out-of-band points_reward edit does not clobber the edit (reviewer MINOR-2)', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    await seedBadges(client);

    // An admin edits points_reward directly, outside the seed script.
    await client.db.update(badges).set({ pointsReward: 999 }).where(eq(badges.slug, 'first-pass'));

    await seedBadges(client); // re-seed — must not overwrite the admin's edit

    const [firstPass] = await client.db.select().from(badges).where(eq(badges.slug, 'first-pass'));
    expect(firstPass?.pointsReward).toBe(999);
  });

  it('re-seeding after a deliberate deactivation does not reactivate the badge (BADGE_INACTIVE ruling, 2026-08-29)', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    await seedBadges(client);

    // A moderator deliberately retires the badge, outside the seed script.
    await client.db.update(badges).set({ isActive: false }).where(eq(badges.slug, 'perfect-score'));

    await seedBadges(client); // re-seed — must not undo the deactivation

    const [perfectScore] = await client.db
      .select()
      .from(badges)
      .where(eq(badges.slug, 'perfect-score'));
    expect(perfectScore?.isActive).toBe(false);
  });
});
