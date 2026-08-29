import { eq } from 'drizzle-orm';

import { ContentRepository } from '../content/content.repository';
import type { DbClient } from './client';
import { auth_user } from './schema/auth.schema';
import { content_translations } from './schema/content.schema';
import { library_items, library_item_translations } from './schema/library.schema';
import { categories } from './schema/taxonomy.schema';
import { hashLibraryUrl } from '../library/library-url';
import { LibraryRepository } from '../library/library.repository';
import { SearchOutboxWriter } from '../search/search-outbox.writer';

/** Stable UUID author for Phase 3 search latency corpus (insert-only; better-auth tables). */
export const SEED_SEARCH_CORPUS_AUTHOR_ID = 'a0000000-0000-4000-8000-0000000000c1';
const SEED_SEARCH_CORPUS_AUTHOR_EMAIL = 'seed-search-corpus@knowhub.local';

const EMPTY_DOC = { type: 'doc', content: [] } as const;

const PUBLISHED_CONTENT: ReadonlyArray<{ title: string; slug: string; summary: string }> = [
  {
    title: 'Matematika asoslari: algebra va geometriya',
    slug: 'matematika-asoslari-algebra-geometriya',
    summary: 'Boshlang‘ich matematika bo‘yicha qisqa darslik.',
  },
  {
    title: 'Fizika: mexanika va energiya',
    slug: 'fizika-mexanika-energiya',
    summary: 'Maktab fizikasi uchun tushuntirishlar.',
  },
  {
    title: 'Kimyo elementlari jadvali',
    slug: 'kimyo-elementlari-jadvali',
    summary: 'Davriy jadval va reaksiyalar kirish.',
  },
  {
    title: 'Biologiya: hujayra tuzilishi',
    slug: 'biologiya-hujayra-tuzilishi',
    summary: 'Organizmning asosiy qurilish bloki.',
  },
  {
    title: 'Ingliz tili grammatikasi',
    slug: 'ingliz-tili-grammatikasi',
    summary: 'Fe’llar va zamonlar bo‘yicha qo‘llanma.',
  },
  {
    title: 'Ona tili: imlo qoidalari',
    slug: 'ona-tili-imlo-qoidalari',
    summary: 'O‘zbek imlosi va tinish belgilari.',
  },
  {
    title: 'Tarix: O‘zbekiston mustaqilligi',
    slug: 'tarix-ozbekiston-mustaqilligi',
    summary: 'XX asr oxiridagi voqealar.',
  },
  {
    title: 'Geografiya: iqlim zonalar',
    slug: 'geografiya-iqlim-zonalari',
    summary: 'Yer sharining iqlim xaritasi.',
  },
  {
    title: 'Informatika: algoritmlar kirish',
    slug: 'informatika-algoritmlar-kirish',
    summary: 'Dasturlash mantig‘i va pseudokod.',
  },
  {
    title: 'Adabiyot: Navoiy asarlari',
    slug: 'adabiyot-navoiy-asarlari',
    summary: 'Xamsa va g‘azellar tanishuv.',
  },
  {
    title: 'Matematika: kvadrat tenglamalar',
    slug: 'matematika-kvadrat-tenglamalar',
    summary: 'Diskriminant va yechim usullari.',
  },
  {
    title: 'Matematika: trigonometriya',
    slug: 'matematika-trigonometriya',
    summary: 'Sinus, kosinus va tangens.',
  },
];

const PUBLISHED_LIBRARY: ReadonlyArray<{ title: string; url: string; description: string }> = [
  {
    title: 'Matematika darsligi — ochiq manba',
    url: 'https://example.com/knowhub-seed/matematika-darsligi',
    description: 'Algebra va geometriya bo‘yicha bepul material.',
  },
  {
    title: 'Fizika laboratoriya ishlari',
    url: 'https://example.com/knowhub-seed/fizika-laboratoriya',
    description: 'Tajribalar va hisobot namunalari.',
  },
  {
    title: 'Kimyo formulalar qo‘llanmasi',
    url: 'https://example.com/knowhub-seed/kimyo-formulalar',
    description: 'Reaksiyalar va muvozanat.',
  },
  {
    title: 'Biologiya atlas',
    url: 'https://example.com/knowhub-seed/biologiya-atlas',
    description: 'Organlar tizimlari sxemalari.',
  },
  {
    title: 'Ingliz tili lug‘ati',
    url: 'https://example.com/knowhub-seed/ingliz-lugat',
    description: 'Kundalik so‘zlar va iboralar.',
  },
  {
    title: 'Tarix hujjatlari arxivi',
    url: 'https://example.com/knowhub-seed/tarix-arxiv',
    description: 'Asrlar bo‘yicha manbalar.',
  },
  {
    title: 'Geografiya xaritalar to‘plami',
    url: 'https://example.com/knowhub-seed/geografiya-xaritalar',
    description: 'Siyosiy va fizik xaritalar.',
  },
  {
    title: 'Informatika dasturlash kursi',
    url: 'https://example.com/knowhub-seed/informatika-kurs',
    description: 'Python va algoritmlar.',
  },
];

async function ensureSeedAuthor(client: DbClient): Promise<void> {
  await client.db
    .insert(auth_user)
    .values({
      id: SEED_SEARCH_CORPUS_AUTHOR_ID,
      name: 'Search corpus seed author',
      email: SEED_SEARCH_CORPUS_AUTHOR_EMAIL,
      emailVerified: true,
    })
    .onConflictDoNothing();
}

async function corpusAlreadySeeded(client: DbClient): Promise<boolean> {
  // Detect by stable slug so older non-UUID seed authors still count as seeded.
  const [row] = await client.db
    .select({ contentId: content_translations.contentId })
    .from(content_translations)
    .where(eq(content_translations.slug, 'matematika-asoslari-algebra-geometriya'))
    .limit(1);
  return row !== undefined;
}

/**
 * Published content + library rows for local search latency measurement (Phase 3).
 * Idempotent: skips when this author already has content. Writes `search_outbox` via repositories.
 */
export async function seedSearchCorpus(client: DbClient): Promise<void> {
  await ensureSeedAuthor(client);

  if (await corpusAlreadySeeded(client)) {
    return;
  }

  const [category] = await client.db.select({ id: categories.id }).from(categories).limit(1);
  if (!category) {
    throw new Error('seedSearchCorpus: default category missing — run seedDefaultCategory first');
  }

  const searchOutbox = new SearchOutboxWriter();
  const contentRepository = new ContentRepository(client, searchOutbox);
  const libraryRepository = new LibraryRepository(client, searchOutbox);
  const publishedAt = new Date('2026-01-15T10:00:00.000Z');

  for (const entry of PUBLISHED_CONTENT) {
    const item = await contentRepository.insertItem({
      authorId: SEED_SEARCH_CORPUS_AUTHOR_ID,
      categoryId: category.id,
      type: 'post',
      originalLocale: 'uz',
      accessLevel: 'public',
    });
    await contentRepository.upsertTranslation({
      contentId: item.id,
      locale: 'uz',
      title: entry.title,
      slug: entry.slug,
      summary: entry.summary,
      bodyJson: EMPTY_DOC,
      bodyHtml: `<p>${entry.summary}</p>`,
      bodyText: entry.summary,
    });
    // `publishItem` now gates on `status = 'in_review'` (the same atomic predicate
    // moderation's decide() relies on) — this seed bypasses moderation entirely, so it
    // must move the item there itself before calling `publishItem`.
    await contentRepository.updateItem(item.id, { status: 'in_review' });
    await contentRepository.publishItem(item.id, publishedAt);
  }

  for (const entry of PUBLISHED_LIBRARY) {
    const urlHash = hashLibraryUrl(entry.url);
    const [libraryRow] = await client.db
      .insert(library_items)
      .values({
        submittedBy: SEED_SEARCH_CORPUS_AUTHOR_ID,
        categoryId: category.id,
        itemType: 'article',
        url: entry.url,
        urlHash,
        status: 'in_review',
      })
      .returning();
    if (!libraryRow) {
      throw new Error('seedSearchCorpus: library insert failed');
    }

    await client.db.insert(library_item_translations).values({
      libraryItemId: libraryRow.id,
      locale: 'uz',
      title: entry.title,
      description: entry.description,
    });

    await libraryRepository.patchItemWithSearchOutbox(libraryRow, { status: 'published' }, []);
  }
}
