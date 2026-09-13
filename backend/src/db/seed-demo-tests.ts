import { eq } from 'drizzle-orm';

import {
  AssessmentRepository,
  type QuestionOptionInput,
  type TestRow,
} from '../assessment/assessment.repository';
import type { DbClient } from './client';
import { certificate_templates } from './schema/certificates.schema';
import type { DemoAccounts } from './seed-demo-accounts';
import type { DemoCategories } from './seed-demo-taxonomy';

const P = (uz: string, ru: string, en: string) => ({ uz, ru, en });

function choiceOptions(
  labels: { uz: [string, string]; ru: [string, string]; en: [string, string] },
  correctIndex: 0 | 1,
): QuestionOptionInput[] {
  return [0, 1].map((index) => ({
    sortOrder: index,
    isCorrect: index === correctIndex,
    translations: (['uz', 'ru', 'en'] as const).map((locale) => ({
      locale,
      text: labels[locale][index]!,
    })),
  }));
}

async function findSystemTemplateId(client: DbClient): Promise<string> {
  const [row] = await client.db
    .select({ id: certificate_templates.id })
    .from(certificate_templates)
    .where(eq(certificate_templates.isSystem, true))
    .orderBy(certificate_templates.createdAt, certificate_templates.id)
    .limit(1);
  if (!row) {
    throw new Error('seedDemoTests: no system certificate template — run db:seed first');
  }
  return row.id;
}

export type DemoTests = {
  certTest: TestRow;
  certTestQuestionIds: string[];
  mixedTest: TestRow;
  teacher2Test: TestRow;
  draftTest: TestRow;
};

/**
 * Three published tests (a certificate-granting single-choice test, a mixed-question-type
 * test, and a plain teacher2 test later used as a learning-path item) plus one draft test
 * — `docs/04-DATA-MODEL.md` § 6. Every pool exceeds its `questionCount`
 * (`question_count_positive`/pool-vs-sample invariant already covered by
 * `seed-assessment.ts`; this file reproduces the same shape for demo-owned tests).
 */
export async function seedDemoTests(
  client: DbClient,
  accounts: DemoAccounts,
  categories: DemoCategories,
): Promise<DemoTests> {
  const repo = new AssessmentRepository(client);
  const systemTemplateId = await findSystemTemplateId(client);

  // --- cert-test: 12 single_choice questions, sample 10, grants a certificate ---
  const certBank = await repo.insertBank({
    ownerId: accounts.teacher.userId,
    categoryId: categories['demo-math']!,
    name: 'Matematika: sertifikatli test savollar banki',
  });

  const certQuestionIds: string[] = [];
  // `answer` is the real result of the arithmetic in `prompt` — the option values below
  // are derived from it, never an unrelated counter, so a question never shows a
  // "correct" answer that does not actually answer its own prompt.
  const arithmetic: Array<{ prompt: [string, string, string]; answer: number }> = [
    { prompt: ['2 + 3 nechaga teng?', 'Чему равно 2 + 3?', 'What is 2 + 3?'], answer: 5 },
    { prompt: ['5 + 7 nechaga teng?', 'Чему равно 5 + 7?', 'What is 5 + 7?'], answer: 12 },
    { prompt: ['9 - 4 nechaga teng?', 'Чему равно 9 - 4?', 'What is 9 - 4?'], answer: 5 },
    { prompt: ['6 × 3 nechaga teng?', 'Чему равно 6 × 3?', 'What is 6 × 3?'], answer: 18 },
    { prompt: ['12 / 4 nechaga teng?', 'Чему равно 12 / 4?', 'What is 12 / 4?'], answer: 3 },
  ];
  for (let i = 0; i < 12; i += 1) {
    const base = arithmetic[i % arithmetic.length]!;
    const correctIndex = (i % 2) as 0 | 1;
    const correctValue = String(base.answer);
    const wrongValue = String(base.answer + 1);
    const question = await repo.insertQuestionWithNested(
      {
        bankId: certBank.id,
        authorId: accounts.teacher.userId,
        type: 'single_choice',
        difficulty: i % 3 === 0 ? 'easy' : 'medium',
        points: 1,
      },
      [
        { locale: 'uz', prompt: `${i + 1}-savol: ${base.prompt[0]}` },
        { locale: 'ru', prompt: `Вопрос ${i + 1}: ${base.prompt[1]}` },
        { locale: 'en', prompt: `Question ${i + 1}: ${base.prompt[2]}` },
      ],
      choiceOptions(
        {
          uz: [correctValue, wrongValue],
          ru: [correctValue, wrongValue],
          en: [correctValue, wrongValue],
        },
        correctIndex,
      ),
      undefined,
    );
    certQuestionIds.push(question.id);
  }

  const certTest = await repo.insertTestWithTranslations(
    {
      authorId: accounts.teacher.userId,
      categoryId: categories['demo-math']!,
      originalLocale: 'uz',
      timeLimitSeconds: 30 * 60,
      questionCount: 10,
      passScorePercent: 70,
      maxAttempts: null,
      shuffleQuestions: true,
      shuffleOptions: true,
      revealAnswers: 'after_submit',
      pointsReward: 15,
      grantsCertificate: true,
      certificateTemplateId: systemTemplateId,
      availableFrom: null,
      availableTo: null,
      accessLevel: 'registered',
    },
    [
      {
        locale: 'uz',
        title: 'Matematika asoslari — sertifikatli test',
        slug: 'demo-cert-matematika-testi',
        description: 'Ushbu testni muvaffaqiyatli topshirganlar sertifikat oladi.',
        instructions: 'Har bir savolga bitta to‘g‘ri javobni tanlang.',
      },
      {
        locale: 'ru',
        title: 'Основы математики — тест с сертификатом',
        slug: 'demo-cert-matematika-testi-ru',
        description: 'Успешная сдача этого теста даёт сертификат.',
      },
      {
        locale: 'en',
        title: 'Math basics — certificate test',
        slug: 'demo-cert-matematika-testi-en',
        description: 'Passing this test awards a certificate.',
      },
    ],
  );
  await repo.replaceTestPool(certTest.id, certQuestionIds);
  await repo.submitTestForReview(certTest.id);
  const publishedCertTest = await repo.publishTest(certTest.id, new Date());
  if (!publishedCertTest) {
    throw new Error('seedDemoTests: failed to publish cert-test');
  }

  // --- mixed-types-test: single/multi/true_false/short_answer, pool 8 sample 6 ---
  const mixedBank = await repo.insertBank({
    ownerId: accounts.teacher.userId,
    categoryId: categories['demo-science']!,
    name: 'Tabiiy fanlar: aralash savol turlari banki',
  });

  const mixedQuestionIds: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    const correctIndex = (i % 2) as 0 | 1;
    const q = await repo.insertQuestionWithNested(
      {
        bankId: mixedBank.id,
        authorId: accounts.teacher.userId,
        type: 'single_choice',
        difficulty: 'easy',
        points: 1,
      },
      [
        { locale: 'uz', prompt: `Fan savoli ${i + 1}: to‘g‘ri javobni tanlang` },
        { locale: 'ru', prompt: `Вопрос по науке ${i + 1}: выберите верный ответ` },
      ],
      choiceOptions(
        {
          uz: [`Variant ${i}-A`, `Variant ${i}-B`],
          ru: [`Вариант ${i}-A`, `Вариант ${i}-B`],
          en: [`Option ${i}-A`, `Option ${i}-B`],
        },
        correctIndex,
      ),
      undefined,
    );
    mixedQuestionIds.push(q.id);
  }
  for (let i = 0; i < 2; i += 1) {
    const q = await repo.insertQuestionWithNested(
      {
        bankId: mixedBank.id,
        authorId: accounts.teacher.userId,
        type: 'multi_choice',
        difficulty: 'medium',
        points: 3,
      },
      [{ locale: 'uz', prompt: `Ko‘p tanlovli savol ${i + 1}: to‘g‘ri javoblarni belgilang` }],
      [
        {
          sortOrder: 0,
          isCorrect: true,
          translations: [{ locale: 'uz', text: 'A variant — to‘g‘ri' }],
        },
        {
          sortOrder: 1,
          isCorrect: false,
          translations: [{ locale: 'uz', text: 'B variant — noto‘g‘ri' }],
        },
        {
          sortOrder: 2,
          isCorrect: true,
          translations: [{ locale: 'uz', text: 'C variant — to‘g‘ri' }],
        },
        {
          sortOrder: 3,
          isCorrect: false,
          translations: [{ locale: 'uz', text: 'D variant — noto‘g‘ri' }],
        },
      ],
      undefined,
    );
    mixedQuestionIds.push(q.id);
  }
  {
    const q = await repo.insertQuestionWithNested(
      {
        bankId: mixedBank.id,
        authorId: accounts.teacher.userId,
        type: 'true_false',
        difficulty: 'easy',
        points: 1,
      },
      [{ locale: 'uz', prompt: 'Suv 100°C da qaynaydi (dengiz sathida) — to‘g‘rimi?' }],
      [
        { sortOrder: 0, isCorrect: true, translations: [{ locale: 'uz', text: 'To‘g‘ri' }] },
        { sortOrder: 1, isCorrect: false, translations: [{ locale: 'uz', text: 'Noto‘g‘ri' }] },
      ],
      undefined,
    );
    mixedQuestionIds.push(q.id);
  }
  {
    const q = await repo.insertQuestionWithNested(
      {
        bankId: mixedBank.id,
        authorId: accounts.teacher.userId,
        type: 'short_answer',
        difficulty: 'easy',
        points: 2,
      },
      [{ locale: 'uz', prompt: 'O‘zbekiston poytaxti qanday shahar?' }],
      undefined,
      [{ matchMode: 'exact', key: 'Toshkent' }],
    );
    mixedQuestionIds.push(q.id);
  }

  const mixedTest = await repo.insertTestWithTranslations(
    {
      authorId: accounts.teacher.userId,
      categoryId: categories['demo-science']!,
      originalLocale: 'uz',
      timeLimitSeconds: 20 * 60,
      questionCount: 6,
      passScorePercent: 60,
      maxAttempts: 3,
      shuffleQuestions: true,
      shuffleOptions: true,
      revealAnswers: 'after_submit',
      pointsReward: 10,
      grantsCertificate: false,
      certificateTemplateId: null,
      availableFrom: null,
      availableTo: null,
      accessLevel: 'registered',
    },
    [
      {
        locale: 'uz',
        title: 'Tabiiy fanlar: aralash savollar testi',
        slug: 'demo-aralash-fan-testi',
        description: 'Bir nechta savol turini o‘z ichiga oladi.',
      },
    ],
  );
  await repo.replaceTestPool(mixedTest.id, mixedQuestionIds);
  await repo.submitTestForReview(mixedTest.id);
  const publishedMixedTest = await repo.publishTest(mixedTest.id, new Date());
  if (!publishedMixedTest) {
    throw new Error('seedDemoTests: failed to publish mixed-types-test');
  }

  // --- teacher2-test: single_choice, pool 8 sample 6, later used in a learning path ---
  const englishBank = await repo.insertBank({
    ownerId: accounts.teacher2.userId,
    categoryId: categories['demo-languages-english']!,
    name: 'Ingliz tili grammatikasi savollar banki',
  });
  const englishQuestionIds: string[] = [];
  const grammar = P('to‘g‘ri shaklni tanlang', 'выберите верную форму', 'choose the correct form');
  for (let i = 0; i < 8; i += 1) {
    const correctIndex = (i % 2) as 0 | 1;
    const q = await repo.insertQuestionWithNested(
      {
        bankId: englishBank.id,
        authorId: accounts.teacher2.userId,
        type: 'single_choice',
        difficulty: i < 4 ? 'easy' : 'medium',
        points: 1,
      },
      [
        { locale: 'uz', prompt: `${i + 1}-savol: ${grammar.uz}` },
        { locale: 'en', prompt: `Question ${i + 1}: ${grammar.en}` },
      ],
      choiceOptions(
        {
          uz: [`go‘es-${i}`, `go‘esed-${i}`],
          ru: [`go‘es-${i}`, `go‘esed-${i}`],
          en: [`goes-${i}`, `goesed-${i}`],
        },
        correctIndex,
      ),
      undefined,
    );
    englishQuestionIds.push(q.id);
  }
  const teacher2Test = await repo.insertTestWithTranslations(
    {
      authorId: accounts.teacher2.userId,
      categoryId: categories['demo-languages-english']!,
      originalLocale: 'uz',
      timeLimitSeconds: 15 * 60,
      questionCount: 6,
      passScorePercent: 65,
      maxAttempts: null,
      shuffleQuestions: true,
      shuffleOptions: true,
      revealAnswers: 'after_submit',
      pointsReward: 10,
      grantsCertificate: false,
      certificateTemplateId: null,
      availableFrom: null,
      availableTo: null,
      accessLevel: 'public',
    },
    [
      {
        locale: 'uz',
        title: 'Ingliz tili grammatikasi — tekshiruv testi',
        slug: 'demo-ingliz-grammatika-testi',
        description: 'Grammatika bo‘yicha bilimlarni tekshiruvchi qisqa test.',
      },
      {
        locale: 'en',
        title: 'English grammar — check test',
        slug: 'demo-ingliz-grammatika-testi-en',
        description: 'A short test checking grammar knowledge.',
      },
    ],
  );
  await repo.replaceTestPool(teacher2Test.id, englishQuestionIds);
  await repo.submitTestForReview(teacher2Test.id);
  const publishedTeacher2Test = await repo.publishTest(teacher2Test.id, new Date());
  if (!publishedTeacher2Test) {
    throw new Error('seedDemoTests: failed to publish teacher2-test');
  }

  // --- draft-test: never submitted for review ---
  const draftBank = await repo.insertBank({
    ownerId: accounts.teacher.userId,
    categoryId: categories['demo-science-physics']!,
    name: 'Fizika: tayyorlanayotgan test banki',
  });
  const draftQuestionIds: string[] = [];
  for (let i = 0; i < 5; i += 1) {
    const correctIndex = (i % 2) as 0 | 1;
    const q = await repo.insertQuestionWithNested(
      {
        bankId: draftBank.id,
        authorId: accounts.teacher.userId,
        type: 'single_choice',
        difficulty: 'medium',
        points: 1,
      },
      [{ locale: 'uz', prompt: `Qoralama savol ${i + 1}` }],
      choiceOptions({ uz: ['A', 'B'], ru: ['A', 'B'], en: ['A', 'B'] }, correctIndex),
      undefined,
    );
    draftQuestionIds.push(q.id);
  }
  const draftTest = await repo.insertTestWithTranslations(
    {
      authorId: accounts.teacher.userId,
      categoryId: categories['demo-science-physics']!,
      originalLocale: 'uz',
      timeLimitSeconds: null,
      questionCount: 4,
      passScorePercent: 60,
      maxAttempts: null,
      shuffleQuestions: true,
      shuffleOptions: true,
      revealAnswers: 'after_submit',
      pointsReward: 5,
      grantsCertificate: false,
      certificateTemplateId: null,
      availableFrom: null,
      availableTo: null,
      accessLevel: 'registered',
    },
    [
      {
        locale: 'uz',
        title: 'Fizika: tayyorlanayotgan test (qoralama)',
        slug: 'demo-fizika-qoralama-testi',
        description: 'Hali nashr etilmagan, tahrirlanmoqda.',
      },
    ],
  );
  await repo.replaceTestPool(draftTest.id, draftQuestionIds);

  return {
    certTest: publishedCertTest,
    certTestQuestionIds: certQuestionIds,
    mixedTest: publishedMixedTest,
    teacher2Test: publishedTeacher2Test,
    draftTest,
  };
}
