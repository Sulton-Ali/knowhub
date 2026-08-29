import { loadInfraEnvFiles } from '../config/infra-env';
import { closeDbClient, createDbClient, type DbClient } from './client';
import { seedAssessment } from './seed-assessment';
import { seedBadges } from './seed-badges';
import { seedCertificateTemplate } from './seed-certificate-template';
import { seedSearchCorpus } from './seed-search-corpus';
import { categories, category_translations } from './schema';

/**
 * Pulled forward from Phase 3 (owner decision, 2026-08-05): content_items.category_id
 * is NOT NULL, so Phase 2 content seeding needs at least one category to reference.
 * Full category catalogue and tag usage counters are Phase 3 work.
 */
const DEFAULT_CATEGORY_SLUG = 'general';

const DEFAULT_CATEGORY_TRANSLATIONS = [
  { locale: 'uz', name: 'Umumiy', description: 'Standart toifa' },
  { locale: 'ru', name: 'Общее', description: 'Категория по умолчанию' },
  { locale: 'en', name: 'General', description: 'Default category' },
] as const;

async function seedDefaultCategory(client: DbClient): Promise<void> {
  const [category] = await client.db
    .insert(categories)
    .values({ slug: DEFAULT_CATEGORY_SLUG, depth: 0, sortOrder: 0, isActive: true })
    .onConflictDoUpdate({
      target: categories.slug,
      set: { isActive: true },
    })
    .returning({ id: categories.id });

  if (!category) {
    throw new Error('Failed to seed default category');
  }

  for (const translation of DEFAULT_CATEGORY_TRANSLATIONS) {
    await client.db
      .insert(category_translations)
      .values({ categoryId: category.id, ...translation })
      .onConflictDoUpdate({
        target: [category_translations.categoryId, category_translations.locale],
        set: { name: translation.name, description: translation.description },
      });
  }
}

export async function seedDatabase(client: DbClient): Promise<void> {
  await seedDefaultCategory(client);
  await seedSearchCorpus(client);
  await seedAssessment(client);
  await seedBadges(client);
  await seedCertificateTemplate(client);
}

async function main(): Promise<void> {
  loadInfraEnvFiles();

  const url = process.env['DATABASE_URL'];
  if (!url) {
    throw new Error('DATABASE_URL is required to run seeds');
  }

  const client = createDbClient(url);

  try {
    await seedDatabase(client);
  } finally {
    await closeDbClient(client);
  }
}

// Only when `pnpm --filter backend db:seed` runs this file — not when tests import seedDatabase.
if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
