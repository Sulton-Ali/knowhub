import { eq, sql } from 'drizzle-orm';

import { AssessmentRepository } from '../assessment/assessment.repository';
import type { DbClient } from './client';
import { test_translations } from './schema/assessment.schema';
import { certificate_templates } from './schema/certificates.schema';
import { auth_user } from './schema/auth.schema';
import { teacher_profiles, user_profiles, user_roles } from './schema/identity.schema';
import { categories } from './schema/taxonomy.schema';

/** Stable seed teacher — owns demo bank/test (insert-only into better-auth `auth_user`). */
export const SEED_ASSESSMENT_TEACHER_ID = 'a0000000-0000-4000-8000-0000000000d1';
const SEED_ASSESSMENT_TEACHER_EMAIL = 'seed-assessment-teacher@knowhub.local';

export const SEED_SYSTEM_CERTIFICATE_TEMPLATE_ID = 'a0000000-0000-4000-8000-0000000000d2';

const SEED_DEMO_TEST_SLUG = 'seed-demo-matematika-test';
const SEED_DEMO_BANK_NAME = 'Demo matematika savollar banki';

/** Pool size must exceed `questionCount` on the seeded test. */
const SEED_POOL_SIZE = 15;
const SEED_SAMPLE_COUNT = 10;

const MINIMAL_CERT_LAYOUT = {
  version: 1,
  fields: [],
} as const;

function choiceOptions(index: number, correctIndex: 0 | 1) {
  const letter = String.fromCharCode(65 + index);
  return [
    {
      sortOrder: 0,
      isCorrect: correctIndex === 0,
      translations: [
        { locale: 'uz' as const, text: `${letter}-0: To‘g‘ri javob` },
        { locale: 'ru' as const, text: `${letter}-0: Верный ответ` },
        { locale: 'en' as const, text: `${letter}-0: Correct` },
      ],
    },
    {
      sortOrder: 1,
      isCorrect: correctIndex === 1,
      translations: [
        { locale: 'uz' as const, text: `${letter}-1: Noto‘g‘ri` },
        { locale: 'ru' as const, text: `${letter}-1: Неверно` },
        { locale: 'en' as const, text: `${letter}-1: Wrong` },
      ],
    },
  ];
}

async function ensureSystemCertificateTemplate(client: DbClient): Promise<string> {
  const [existing] = await client.db
    .select({ id: certificate_templates.id })
    .from(certificate_templates)
    .where(eq(certificate_templates.isSystem, true))
    .limit(1);

  if (existing) {
    return existing.id;
  }

  const [inserted] = await client.db
    .insert(certificate_templates)
    .values({
      id: SEED_SYSTEM_CERTIFICATE_TEMPLATE_ID,
      ownerId: null,
      name: 'System default',
      layout: MINIMAL_CERT_LAYOUT,
      isSystem: true,
    })
    .onConflictDoNothing()
    .returning({ id: certificate_templates.id });

  if (inserted) {
    return inserted.id;
  }

  const [afterConflict] = await client.db
    .select({ id: certificate_templates.id })
    .from(certificate_templates)
    .where(eq(certificate_templates.id, SEED_SYSTEM_CERTIFICATE_TEMPLATE_ID))
    .limit(1);
  if (!afterConflict) {
    throw new Error('seedAssessment: system certificate template missing after insert');
  }
  return afterConflict.id;
}

async function ensureVerifiedTeacher(client: DbClient): Promise<void> {
  await client.db
    .insert(auth_user)
    .values({
      id: SEED_ASSESSMENT_TEACHER_ID,
      name: 'Seed assessment teacher',
      email: SEED_ASSESSMENT_TEACHER_EMAIL,
      emailVerified: true,
    })
    .onConflictDoNothing();

  await client.db
    .insert(user_profiles)
    .values({
      userId: SEED_ASSESSMENT_TEACHER_ID,
      firstName: 'Seed',
      lastName: 'Teacher',
      locale: 'uz',
    })
    .onConflictDoUpdate({
      target: user_profiles.userId,
      set: { firstName: 'Seed', lastName: 'Teacher' },
    });

  await client.db
    .insert(user_roles)
    .values({ userId: SEED_ASSESSMENT_TEACHER_ID, role: 'teacher' })
    .onConflictDoNothing();

  await client.db
    .insert(teacher_profiles)
    .values({ userId: SEED_ASSESSMENT_TEACHER_ID, status: 'verified' })
    .onConflictDoUpdate({
      target: teacher_profiles.userId,
      set: { status: 'verified' },
    });
}

async function assessmentDemoAlreadySeeded(client: DbClient): Promise<boolean> {
  const [row] = await client.db
    .select({ testId: test_translations.testId })
    .from(test_translations)
    .where(eq(test_translations.slug, SEED_DEMO_TEST_SLUG))
    .limit(1);
  return row !== undefined;
}

/**
 * Demo question bank + draft test (pool larger than sample count) and system certificate template.
 * Idempotent: safe to run on every `db:seed`.
 */
export async function seedAssessment(client: DbClient): Promise<void> {
  await ensureSystemCertificateTemplate(client);
  await ensureVerifiedTeacher(client);

  if (await assessmentDemoAlreadySeeded(client)) {
    return;
  }

  const [category] = await client.db.select({ id: categories.id }).from(categories).limit(1);
  if (!category) {
    throw new Error('seedAssessment: default category missing — run seedDefaultCategory first');
  }

  const repo = new AssessmentRepository(client);

  const bank = await repo.insertBank({
    ownerId: SEED_ASSESSMENT_TEACHER_ID,
    categoryId: category.id,
    name: SEED_DEMO_BANK_NAME,
  });

  const questionIds: string[] = [];
  for (let i = 0; i < SEED_POOL_SIZE; i += 1) {
    const correctIndex = (i % 2) as 0 | 1;
    const question = await repo.insertQuestionWithNested(
      {
        bankId: bank.id,
        authorId: SEED_ASSESSMENT_TEACHER_ID,
        type: 'single_choice',
        difficulty: i % 3 === 0 ? 'easy' : 'medium',
        points: 1,
      },
      [
        {
          locale: 'uz',
          prompt: `Demo savol ${i + 1}: 2 + 2 nechaga teng?`,
          explanation: '2 + 2 = 4',
        },
        {
          locale: 'ru',
          prompt: `Демо вопрос ${i + 1}: чему равно 2 + 2?`,
          explanation: '2 + 2 = 4',
        },
        {
          locale: 'en',
          prompt: `Demo question ${i + 1}: what is 2 + 2?`,
          explanation: '2 + 2 = 4',
        },
      ],
      choiceOptions(i, correctIndex),
      undefined,
    );
    questionIds.push(question.id);
  }

  const test = await repo.insertTestWithTranslations(
    {
      authorId: SEED_ASSESSMENT_TEACHER_ID,
      categoryId: category.id,
      originalLocale: 'uz',
      timeLimitSeconds: 30 * 60,
      questionCount: SEED_SAMPLE_COUNT,
      passScorePercent: 70,
      maxAttempts: null,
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
        title: 'Demo matematika testi',
        slug: SEED_DEMO_TEST_SLUG,
        description: 'Seed: 10 ta savol 15 tadan tanlanadi.',
        instructions: 'Har bir savolga bitta javob tanlang.',
      },
      {
        locale: 'ru',
        title: 'Демо-тест по математике',
        slug: `${SEED_DEMO_TEST_SLUG}-ru`,
        description: 'Seed: 10 вопросов из пула 15.',
      },
      {
        locale: 'en',
        title: 'Demo math test',
        slug: `${SEED_DEMO_TEST_SLUG}-en`,
        description: 'Seed: sample 10 from pool of 15.',
      },
    ],
  );

  await repo.replaceTestPool(test.id, questionIds);

  const poolCount = await repo.countPoolQuestions(test.id);
  if (poolCount <= test.questionCount) {
    throw new Error(
      `seedAssessment: pool (${poolCount}) must exceed questionCount (${test.questionCount})`,
    );
  }
}

/** Used by integration tests — assert seeded demo invariants without importing Nest. */
export async function assertSeedAssessmentInvariants(client: DbClient): Promise<void> {
  const [systemTemplate] = await client.db
    .select({ id: certificate_templates.id })
    .from(certificate_templates)
    .where(eq(certificate_templates.isSystem, true))
    .limit(1);
  if (!systemTemplate) {
    throw new Error('assertSeedAssessmentInvariants: missing system certificate template');
  }

  const bankCountResult = await client.db.execute<{ count: string }>(sql`
    SELECT count(*)::text AS count FROM question_banks
    WHERE owner_id = ${SEED_ASSESSMENT_TEACHER_ID}
  `);
  const bankCount = Number(bankCountResult.rows[0]?.count ?? '0');
  if (bankCount < 1) {
    throw new Error('assertSeedAssessmentInvariants: expected at least one seed bank');
  }

  const poolResult = await client.db.execute<{ pool: string; sample: string }>(sql`
    SELECT
      (SELECT count(*) FROM test_questions tq
        JOIN tests t ON t.id = tq.test_id
        JOIN test_translations tt ON tt.test_id = t.id
        WHERE tt.slug = ${SEED_DEMO_TEST_SLUG})::text AS pool,
      (SELECT t.question_count FROM tests t
        JOIN test_translations tt ON tt.test_id = t.id
        WHERE tt.slug = ${SEED_DEMO_TEST_SLUG}
        LIMIT 1)::text AS sample
  `);
  const pool = Number(poolResult.rows[0]?.pool ?? '0');
  const sample = Number(poolResult.rows[0]?.sample ?? '0');
  if (pool <= sample || sample === 0) {
    throw new Error(
      `assertSeedAssessmentInvariants: pool (${pool}) must exceed questionCount (${sample})`,
    );
  }
}
