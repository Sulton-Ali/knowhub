import { PathsRepository } from '../paths/paths.repository';
import type { DbClient } from './client';
import type { DemoAccounts } from './seed-demo-accounts';
import type { DemoCategories } from './seed-demo-taxonomy';
import type { DemoContentItem } from './seed-demo-content';
import type { DemoTests } from './seed-demo-tests';

/**
 * Two published learning paths (`docs/04-DATA-MODEL.md` § 9): one teacher@ path mixing
 * only content items (student@ partially progressed through it), and one teacher2@ path
 * that mixes a content item with `teacher2Test` — the "test attached to content" coverage
 * item from the brief, read as a path whose steps are not all the same `item_type`.
 */
export async function seedDemoPaths(
  client: DbClient,
  accounts: DemoAccounts,
  categories: DemoCategories,
  content: DemoContentItem[],
  tests: DemoTests,
): Promise<void> {
  const repo = new PathsRepository(client);

  const published = content.filter((item) => item.status === 'published');
  const algebraItems = published.filter((item) => item.categorySlug === 'demo-math-algebra');
  const englishItems = published.filter((item) => item.categorySlug === 'demo-languages-english');

  // --- Path 1 (teacher@): content only, student@ partially progressed ---
  const path1 = await repo.insertPathWithTranslations(
    {
      authorId: accounts.teacher.userId,
      categoryId: categories['demo-math']!,
      accessLevel: 'public',
      coverMediaId: null,
    },
    [
      {
        locale: 'uz',
        title: "Matematika asoslari yo'nalishi",
        slug: 'demo-matematika-asoslari-yonalishi',
        description: "Algebra bo'yicha bosqichma-bosqich o'quv yo'nalishi.",
      },
      {
        locale: 'ru',
        title: 'Курс «Основы математики»',
        slug: 'demo-matematika-asoslari-yonalishi-ru',
        description: 'Пошаговый учебный курс по алгебре.',
      },
    ],
  );
  await repo.replaceItems(
    path1.id,
    algebraItems.slice(0, 2).map((item) => ({
      itemType: 'content' as const,
      contentId: item.id,
      isRequired: true,
    })),
  );
  await repo.patchPathWithTranslations(path1.id, { status: 'published' }, []);

  const path1Items = await repo.listItems(path1.id);
  if (path1Items[0]) {
    // student@ completed the first required step, not the second — a partial-progress path.
    await repo.completeItem(accounts.student.userId, path1Items[0].id);
  }

  // --- Path 2 (teacher2@): content + a test in the same path ---
  const path2 = await repo.insertPathWithTranslations(
    {
      authorId: accounts.teacher2.userId,
      categoryId: categories['demo-languages-english']!,
      accessLevel: 'public',
      coverMediaId: null,
    },
    [
      {
        locale: 'uz',
        title: "Ingliz tili grammatikasi yo'nalishi",
        slug: 'demo-ingliz-grammatika-yonalishi',
        description: "O'qish va test topshirishni birlashtirgan yo'nalish.",
      },
    ],
  );
  const path2Items: (
    | { itemType: 'content'; contentId: string; isRequired: boolean }
    | { itemType: 'test'; testId: string; isRequired: boolean }
  )[] = [];
  if (englishItems[0]) {
    path2Items.push({ itemType: 'content', contentId: englishItems[0].id, isRequired: true });
  }
  path2Items.push({ itemType: 'test', testId: tests.teacher2Test.id, isRequired: true });
  await repo.replaceItems(path2.id, path2Items);
  await repo.patchPathWithTranslations(path2.id, { status: 'published' }, []);
}
