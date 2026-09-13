import type { ContentStatus, LibraryItemType, LocaleCode } from '@knowhub/contracts';

import { hashLibraryUrl } from '../library/library-url';
import { LibraryRepository } from '../library/library.repository';
import { SearchOutboxWriter } from '../search/search-outbox.writer';
import type { DbClient } from './client';
import type { DemoAccounts } from './seed-demo-accounts';
import type { DemoCategories } from './seed-demo-taxonomy';

type LibrarySpec = {
  url: string;
  itemType: LibraryItemType;
  status: ContentStatus;
  submittedBy: 'teacher' | 'teacher2';
  categorySlug: string;
  contentLocale: LocaleCode;
  title: string;
  description: string;
  sourceName?: string;
  authorName?: string;
  publishedYear?: number;
};

/** ~15 library links, mixed statuses and categories (`docs/04-DATA-MODEL.md` § 5). Real
 * `example.com`-namespaced URLs — never a live third-party link, same convention
 * `seed-search-corpus.ts` already uses for its own library rows. */
const LIBRARY_SPECS: LibrarySpec[] = [
  {
    url: 'https://example.com/knowhub-demo/algebra-darslik',
    itemType: 'book',
    status: 'published',
    submittedBy: 'teacher',
    categorySlug: 'demo-math-algebra',
    contentLocale: 'uz',
    title: 'Algebra darsligi, 8-sinf',
    description: 'Milliy dastur asosida tayyorlangan algebra darsligi.',
    sourceName: 'Cho‘lpon nashriyoti',
    publishedYear: 2023,
  },
  {
    url: 'https://example.com/knowhub-demo/geometriya-masalalar',
    itemType: 'book',
    status: 'published',
    submittedBy: 'teacher',
    categorySlug: 'demo-math-geometry',
    contentLocale: 'uz',
    title: 'Geometriyadan masalalar to‘plami',
    description: 'Turli qiyinlik darajasidagi geometrik masalalar.',
    publishedYear: 2021,
  },
  {
    url: 'https://example.com/knowhub-demo/matematika-jurnal',
    itemType: 'article',
    status: 'in_review',
    submittedBy: 'teacher2',
    categorySlug: 'demo-math',
    contentLocale: 'ru',
    title: 'Журнал «Математика в школе»',
    description: 'Свежий выпуск с методическими материалами.',
    sourceName: 'Matematika jurnali',
  },
  {
    url: 'https://example.com/knowhub-demo/fizika-qonun-huj',
    itemType: 'law',
    status: 'published',
    submittedBy: 'teacher',
    categorySlug: 'demo-science-physics',
    contentLocale: 'uz',
    title: 'Ta’lim to‘g‘risidagi qonun (fan ta’limi bo‘limi)',
    description: 'Fan ta’limiga oid me’yoriy-huquqiy hujjat.',
    publishedYear: 2020,
  },
  {
    url: 'https://example.com/knowhub-demo/fizika-lab-normativ',
    itemType: 'norm',
    status: 'published',
    submittedBy: 'teacher',
    categorySlug: 'demo-science-physics',
    contentLocale: 'uz',
    title: 'Fizika laboratoriyasi xavfsizlik normativi',
    description: 'Laboratoriya mashg‘ulotlari uchun xavfsizlik me’yorlari.',
  },
  {
    url: 'https://example.com/knowhub-demo/biologiya-maqola',
    itemType: 'article',
    status: 'published',
    submittedBy: 'teacher2',
    categorySlug: 'demo-science-biology',
    contentLocale: 'uz',
    title: 'Genetika sohasidagi so‘nggi tadqiqotlar',
    description: 'DNK tuzilishi bo‘yicha ilmiy maqola sharhi.',
    publishedYear: 2024,
  },
  {
    url: 'https://example.com/knowhub-demo/biologiya-kurs',
    itemType: 'course',
    status: 'rejected',
    submittedBy: 'teacher2',
    categorySlug: 'demo-science-biology',
    contentLocale: 'en',
    title: 'Introduction to Molecular Biology (online course)',
    description: 'Manba havolasi ishlamayapti — qayta yuborilishi kerak.',
  },
  {
    url: 'https://example.com/knowhub-demo/ingliz-tili-grammatika',
    itemType: 'book',
    status: 'published',
    submittedBy: 'teacher2',
    categorySlug: 'demo-languages-english',
    contentLocale: 'en',
    title: 'English Grammar in Use',
    description: 'Klassik grammatika qo‘llanmasi, boshlang‘ich va o‘rta daraja uchun.',
    authorName: 'Raymond Murphy',
    publishedYear: 2019,
  },
  {
    url: 'https://example.com/knowhub-demo/ingliz-tili-video-kurs',
    itemType: 'video',
    status: 'published',
    submittedBy: 'teacher2',
    categorySlug: 'demo-languages-english',
    contentLocale: 'en',
    title: 'Free English Speaking Practice Playlist',
    description: 'Og‘zaki nutqni rivojlantirish uchun video darslar to‘plami.',
  },
  {
    url: 'https://example.com/knowhub-demo/ona-tili-qomus',
    itemType: 'other',
    status: 'draft',
    submittedBy: 'teacher2',
    categorySlug: 'demo-languages',
    contentLocale: 'uz',
    title: 'Ona tili izohli lug‘ati (loyiha)',
    description: 'Hali to‘liq tayyor emas, tahrirlanmoqda.',
  },
  {
    url: 'https://example.com/knowhub-demo/matematika-olimpiada-arxiv',
    itemType: 'article',
    status: 'archived',
    submittedBy: 'teacher',
    categorySlug: 'demo-math',
    contentLocale: 'uz',
    title: 'O‘tgan yillar olimpiada masalalari (arxiv)',
    description: 'Yangi to‘plam bilan almashtirilgan eski arxiv.',
    publishedYear: 2018,
  },
  {
    url: 'https://example.com/knowhub-demo/fizika-video-arxiv',
    itemType: 'video',
    status: 'archived',
    submittedBy: 'teacher',
    categorySlug: 'demo-science-physics',
    contentLocale: 'uz',
    title: 'Eski fizika video darsi (arxiv)',
    description: 'Sifat past bo‘lgani uchun arxivlangan.',
  },
  {
    url: 'https://example.com/knowhub-demo/geometriya-onlayn-kurs',
    itemType: 'course',
    status: 'published',
    submittedBy: 'teacher',
    categorySlug: 'demo-math-geometry',
    contentLocale: 'ru',
    title: 'Онлайн-курс по геометрии для школьников',
    description: 'Бесплатный курс с видеоуроками и тестами.',
  },
  {
    url: 'https://example.com/knowhub-demo/ingliz-idioma-maqola',
    itemType: 'article',
    status: 'in_review',
    submittedBy: 'teacher2',
    categorySlug: 'demo-languages-english',
    contentLocale: 'uz',
    title: 'Ingliz tilidagi 100 ta foydali idioma',
    description: 'Kundalik nutqda tez-tez uchraydigan iboralar ro‘yxati.',
  },
  {
    url: 'https://example.com/knowhub-demo/til-sertifikatlari-huj',
    itemType: 'norm',
    status: 'published',
    submittedBy: 'teacher2',
    categorySlug: 'demo-languages',
    contentLocale: 'uz',
    title: 'Xalqaro til sertifikatlari tan olinishi tartibi',
    description: 'IELTS, TOEFL kabi sertifikatlarni tan olish tartibiga oid hujjat.',
  },
];

export type DemoLibraryItem = { id: string; status: ContentStatus };

export async function seedDemoLibrary(
  client: DbClient,
  accounts: DemoAccounts,
  categories: DemoCategories,
): Promise<DemoLibraryItem[]> {
  const repo = new LibraryRepository(client, new SearchOutboxWriter());
  const created: DemoLibraryItem[] = [];

  for (const spec of LIBRARY_SPECS) {
    const categoryId = categories[spec.categorySlug];
    if (!categoryId) {
      throw new Error(`seedDemoLibrary: unknown category ${spec.categorySlug}`);
    }

    // Every non-`published` status is a direct insert — only `published` is searchable
    // (`docs/04-DATA-MODEL.md` § Search outbox rule 1), so only that branch below writes
    // an outbox row, via `transitionFromInReview`, the same repository method
    // `ModerationService#decide` itself calls.
    const insertStatus = spec.status === 'published' ? 'in_review' : spec.status;

    const row = await repo.insertItemWithTranslations(
      {
        submittedBy: accounts[spec.submittedBy].userId,
        categoryId,
        itemType: spec.itemType,
        url: spec.url,
        urlHash: hashLibraryUrl(spec.url),
        sourceName: spec.sourceName ?? null,
        authorName: spec.authorName ?? null,
        publishedYear: spec.publishedYear ?? null,
        contentLocale: spec.contentLocale,
        status: insertStatus,
      },
      [{ locale: spec.contentLocale, title: spec.title, description: spec.description }],
    );

    let finalStatus: ContentStatus = insertStatus;
    if (spec.status === 'published') {
      const published = await repo.transitionFromInReview(row.id, 'published');
      if (!published) {
        throw new Error(`seedDemoLibrary: publish failed for ${spec.url}`);
      }
      finalStatus = 'published';
    }

    created.push({ id: row.id, status: finalStatus });
  }

  return created;
}
