import { eq } from 'drizzle-orm';

import type { DbClient } from './client';
import {
  categories,
  category_translations,
  tag_translations,
  tags,
} from './schema/taxonomy.schema';

type Translations = { uz: string; ru: string; en: string };

type CategorySpec = {
  slug: string;
  translations: Translations;
  children?: CategorySpec[];
};

/** A 2-level tree (5 parents, matching depth<=2 with room for a child level; children
 * bring the total to 8 categories) — every category has all three locale translations
 * (`docs/04-DATA-MODEL.md` § 2: "must have a translation in all three locales before it
 * can be activated"). */
const CATEGORY_TREE: CategorySpec[] = [
  {
    slug: 'demo-math',
    translations: { uz: 'Matematika', ru: 'Математика', en: 'Mathematics' },
    children: [
      { slug: 'demo-math-algebra', translations: { uz: 'Algebra', ru: 'Алгебра', en: 'Algebra' } },
      {
        slug: 'demo-math-geometry',
        translations: { uz: 'Geometriya', ru: 'Геометрия', en: 'Geometry' },
      },
    ],
  },
  {
    slug: 'demo-science',
    translations: { uz: 'Tabiiy fanlar', ru: 'Естественные науки', en: 'Natural sciences' },
    children: [
      { slug: 'demo-science-physics', translations: { uz: 'Fizika', ru: 'Физика', en: 'Physics' } },
      {
        slug: 'demo-science-biology',
        translations: { uz: 'Biologiya', ru: 'Биология', en: 'Biology' },
      },
    ],
  },
  {
    slug: 'demo-languages',
    translations: { uz: 'Tillar', ru: 'Языки', en: 'Languages' },
    children: [
      {
        slug: 'demo-languages-english',
        translations: { uz: 'Ingliz tili', ru: 'Английский язык', en: 'English' },
      },
    ],
  },
];

export type DemoCategories = Record<string, string>; // slug -> id

async function ensureCategory(
  client: DbClient,
  slug: string,
  parentId: string | null,
  depth: number,
  sortOrder: number,
  translations: Translations,
): Promise<string> {
  const [existing] = await client.db
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.slug, slug))
    .limit(1);

  const id =
    existing?.id ??
    (
      await client.db
        .insert(categories)
        .values({ slug, parentId, depth, sortOrder, isActive: true })
        .onConflictDoNothing({ target: categories.slug })
        .returning({ id: categories.id })
    )[0]?.id;

  const resolvedId = id ?? (await requireCategoryId(client, slug));

  for (const [locale, name] of Object.entries(translations) as ['uz' | 'ru' | 'en', string][]) {
    await client.db
      .insert(category_translations)
      .values({ categoryId: resolvedId, locale, name })
      .onConflictDoUpdate({
        target: [category_translations.categoryId, category_translations.locale],
        set: { name },
      });
  }

  return resolvedId;
}

async function requireCategoryId(client: DbClient, slug: string): Promise<string> {
  const [row] = await client.db
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.slug, slug))
    .limit(1);
  if (!row) {
    throw new Error(`seedDemoTaxonomy: category ${slug} missing after insert`);
  }
  return row.id;
}

export async function seedDemoCategories(client: DbClient): Promise<DemoCategories> {
  const bySlug: DemoCategories = {};
  let sortOrder = 0;
  for (const parent of CATEGORY_TREE) {
    const parentId = await ensureCategory(
      client,
      parent.slug,
      null,
      0,
      sortOrder,
      parent.translations,
    );
    bySlug[parent.slug] = parentId;
    sortOrder += 1;

    let childSort = 0;
    for (const child of parent.children ?? []) {
      const childId = await ensureCategory(
        client,
        child.slug,
        parentId,
        1,
        childSort,
        child.translations,
      );
      bySlug[child.slug] = childId;
      childSort += 1;
    }
  }
  return bySlug;
}

const TAG_SPECS: ReadonlyArray<{ slug: string; translations: Translations }> = [
  { slug: 'demo-tag-algebra', translations: { uz: 'algebra', ru: 'алгебра', en: 'algebra' } },
  {
    slug: 'demo-tag-geometry',
    translations: { uz: 'geometriya', ru: 'геометрия', en: 'geometry' },
  },
  { slug: 'demo-tag-mechanics', translations: { uz: 'mexanika', ru: 'механика', en: 'mechanics' } },
  { slug: 'demo-tag-genetics', translations: { uz: 'genetika', ru: 'генетика', en: 'genetics' } },
  { slug: 'demo-tag-grammar', translations: { uz: 'grammatika', ru: 'грамматика', en: 'grammar' } },
  {
    slug: 'demo-tag-vocabulary',
    translations: { uz: "lug'at", ru: 'словарь', en: 'vocabulary' },
  },
  {
    slug: 'demo-tag-exam-prep',
    translations: { uz: 'imtihonga tayyorgarlik', ru: 'подготовка к экзамену', en: 'exam prep' },
  },
  {
    slug: 'demo-tag-beginner',
    translations: { uz: "boshlang'ich", ru: 'начальный', en: 'beginner' },
  },
  {
    slug: 'demo-tag-advanced',
    translations: { uz: 'chuqurlashtirilgan', ru: 'продвинутый', en: 'advanced' },
  },
  {
    slug: 'demo-tag-video-lesson',
    translations: { uz: 'video dars', ru: 'видеоурок', en: 'video lesson' },
  },
  { slug: 'demo-tag-practice', translations: { uz: 'amaliyot', ru: 'практика', en: 'practice' } },
  { slug: 'demo-tag-olympiad', translations: { uz: 'olimpiada', ru: 'олимпиада', en: 'olympiad' } },
];

export type DemoTags = Record<string, string>; // slug -> id

export async function seedDemoTags(client: DbClient): Promise<DemoTags> {
  const bySlug: DemoTags = {};
  for (const spec of TAG_SPECS) {
    const [existing] = await client.db
      .select({ id: tags.id })
      .from(tags)
      .where(eq(tags.slug, spec.slug))
      .limit(1);

    const id =
      existing?.id ??
      (
        await client.db
          .insert(tags)
          .values({ slug: spec.slug })
          .onConflictDoNothing({ target: tags.slug })
          .returning({ id: tags.id })
      )[0]?.id;

    const resolvedId =
      id ??
      (
        await client.db.select({ id: tags.id }).from(tags).where(eq(tags.slug, spec.slug)).limit(1)
      )[0]?.id;
    if (!resolvedId) {
      throw new Error(`seedDemoTaxonomy: tag ${spec.slug} missing after insert`);
    }

    for (const [locale, name] of Object.entries(spec.translations) as [
      'uz' | 'ru' | 'en',
      string,
    ][]) {
      await client.db
        .insert(tag_translations)
        .values({ tagId: resolvedId, locale, name })
        .onConflictDoUpdate({
          target: [tag_translations.tagId, tag_translations.locale],
          set: { name },
        });
    }

    bySlug[spec.slug] = resolvedId;
  }
  return bySlug;
}
