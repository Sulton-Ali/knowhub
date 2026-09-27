import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';

import type { AttemptStatus, LocaleCode, MatchMode, QuestionType } from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { auth_user } from '../db/schema/auth.schema';
import {
  question_banks,
  question_option_translations,
  question_options,
  question_translations,
  questions,
  short_answer_keys,
  test_questions,
  tests,
} from '../db/schema/assessment.schema';
import { attempt_answers, attempt_questions, test_attempts } from '../db/schema/attempts.schema';
import { categories } from '../db/schema/taxonomy.schema';
import { AuthzService } from '../auth/guards/authz.service';
import { BadgesEvaluationService } from '../badges/badges-evaluation.service';
import { BadgesRepository } from '../badges/badges.repository';
import { CertificatesRepository } from '../certificates/certificates.repository';
import { CertificatesService } from '../certificates/certificates.service';
import { CertificateRenderQueueService } from '../certificates/render/certificate-render-queue.service';
import { PathsRepository } from '../paths/paths.repository';
import type { LeaderboardQueueService } from '../scoring/leaderboard-queue.service';
import type { ScoringRebuildQueueService } from '../scoring/scoring-rebuild-queue.service';
import { AttemptsPostGradingService } from './attempts-post-grading.service';
import { AttemptsReviewReadRepository } from './attempts-review-read.repository';
import { AttemptsSnapshotWriteRepository } from './attempts-snapshot-write.repository';

/**
 * Test-only fixture builder for the attempts module's Testcontainers suites. Legitimately
 * writes the frozen secret columns — it is seeding realistic authored-then-frozen rows,
 * the same category `scripts/guards.sh` already allow-lists `assessment.integration.test.ts`
 * for on the authoring side. Kept out of `attempts.integration.test.ts` and
 * `attempts-grading.integration.test.ts` themselves so those two files — the ones that
 * PROVE secrecy holds and PROVE grading extracts correctly — stay covered by the grep
 * guard: if a future edit ever weakens an assertion in either, the guard is still live
 * over the file where that would matter.
 *
 * The frozen `attempt_question_options` / `attempt_question_answer_keys` rows are written
 * through `AttemptsSnapshotWriteRepository` (not a raw insert here) — the same write-only
 * path T4 will use at attempt start, so this fixture also doubles as that repository's
 * only exercise today.
 */

export type AttemptsFixture = {
  testId: string;
  teacherId: string;
  studentId: string;
  bankId: string;
  choiceQuestionId: string;
  correctOptionId: string;
  wrongOptionId: string;
  shortAnswerQuestionId: string;
  attemptId: string;
  choiceAttemptQuestionId: string;
  shortAnswerAttemptQuestionId: string;
};

/**
 * Returns any existing `categories` row, or inserts one if the table is empty — these
 * fixtures don't care which category they get, only that one exists to satisfy
 * `tests.category_id`. Kept self-contained rather than relying on ambient seed data: a
 * fresh Testcontainers Postgres has no `categories` rows at all until something inserts
 * one, and a `describe` block earlier in the same file (or a `db:seed` run against a
 * shared dev database) is not something a suite should have to depend on running first.
 * `slug` is unique, so the fallback insert uses a random one.
 */
async function ensureAnyCategory(client: DbClient): Promise<{ id: string }> {
  const [existing] = await client.db.select({ id: categories.id }).from(categories).limit(1);
  if (existing) {
    return existing;
  }
  const [inserted] = await client.db
    .insert(categories)
    .values({ slug: `attempts-fixture-${randomUUID()}`, depth: 0 })
    .returning({ id: categories.id });
  if (!inserted) {
    throw new Error('ensureAnyCategory: insert returned no row');
  }
  return inserted;
}

export async function insertUser(client: DbClient, id: string, email: string): Promise<string> {
  const [user] = await client.db
    .insert(auth_user)
    .values({ id, name: id, email })
    .returning({ id: auth_user.id });
  if (!user) {
    throw new Error(`failed to insert test auth_user ${id}`);
  }
  return user.id;
}

export async function seedAttemptsFixture(client: DbClient): Promise<AttemptsFixture> {
  const category = await ensureAnyCategory(client);

  const teacherId = await insertUser(
    client,
    'attempts-repo-teacher',
    'attempts-repo-teacher@example.com',
  );
  const studentId = await insertUser(
    client,
    'attempts-repo-student',
    'attempts-repo-student@example.com',
  );

  const [bank] = await client.db
    .insert(question_banks)
    .values({ ownerId: teacherId, categoryId: category.id, name: 'T3 repository test bank' })
    .returning({ id: question_banks.id });
  if (!bank) {
    throw new Error('question_banks insert returned no row');
  }

  const [testRow] = await client.db
    .insert(tests)
    .values({
      authorId: teacherId,
      categoryId: category.id,
      originalLocale: 'uz',
      questionCount: 2,
    })
    .returning({ id: tests.id });
  if (!testRow) {
    throw new Error('tests insert returned no row');
  }
  const testId = testRow.id;

  // --- Choice question: live authoring rows (secrets live here, not frozen yet) ---
  const [choiceQuestion] = await client.db
    .insert(questions)
    .values({ bankId: bank.id, authorId: teacherId, type: 'single_choice', points: 1 })
    .returning({ id: questions.id });
  if (!choiceQuestion) {
    throw new Error('questions insert returned no row');
  }
  const choiceQuestionId = choiceQuestion.id;

  await client.db.insert(question_translations).values({
    questionId: choiceQuestionId,
    locale: 'uz',
    prompt: "O'zbekiston poytaxti qaysi shahar?",
    explanation: 'Toshkent 1930-yildan beri poytaxt.',
  });

  const [correctOption] = await client.db
    .insert(question_options)
    .values({ questionId: choiceQuestionId, sortOrder: 0, isCorrect: true })
    .returning({ id: question_options.id });
  const [wrongOption] = await client.db
    .insert(question_options)
    .values({ questionId: choiceQuestionId, sortOrder: 1, isCorrect: false })
    .returning({ id: question_options.id });
  if (!correctOption || !wrongOption) {
    throw new Error('question_options insert returned no row');
  }
  const correctOptionId = correctOption.id;
  const wrongOptionId = wrongOption.id;

  await client.db.insert(question_option_translations).values([
    { optionId: correctOptionId, locale: 'uz', text: 'Toshkent' },
    { optionId: wrongOptionId, locale: 'uz', text: 'Samarqand' },
  ]);

  // --- Short-answer question ---
  const [shortAnswerQuestion] = await client.db
    .insert(questions)
    .values({ bankId: bank.id, authorId: teacherId, type: 'short_answer', points: 1 })
    .returning({ id: questions.id });
  if (!shortAnswerQuestion) {
    throw new Error('short-answer questions insert returned no row');
  }
  const shortAnswerQuestionId = shortAnswerQuestion.id;

  await client.db.insert(question_translations).values({
    questionId: shortAnswerQuestionId,
    locale: 'uz',
    prompt: 'Fransiya poytaxti nima?',
  });

  await client.db.insert(short_answer_keys).values({
    questionId: shortAnswerQuestionId,
    matchMode: 'exact',
    answerNorm: 'parij',
    answerText: 'Parij',
  });

  // --- The attempt and its frozen snapshot (what attempts.repository.ts reads) ---
  const [attempt] = await client.db
    .insert(test_attempts)
    .values({
      testId,
      userId: studentId,
      attemptNo: 1,
      status: 'in_progress',
      locale: 'uz',
      pointsPossible: 2,
    })
    .returning({ id: test_attempts.id });
  if (!attempt) {
    throw new Error('test_attempts insert returned no row');
  }
  const attemptId = attempt.id;

  // translationFallback differs across the two rows on purpose — a per-question flag
  // must thread independently through findAttemptPaper, not just carry whatever the
  // first row happened to get.
  const [choiceAttemptQuestion] = await client.db
    .insert(attempt_questions)
    .values({
      attemptId,
      questionId: choiceQuestionId,
      sortOrder: 0,
      pointsPossible: 1,
      prompt: "O'zbekiston poytaxti qaysi shahar?",
      translationFallback: false,
    })
    .returning({ id: attempt_questions.id });
  const [shortAnswerAttemptQuestion] = await client.db
    .insert(attempt_questions)
    .values({
      attemptId,
      questionId: shortAnswerQuestionId,
      sortOrder: 1,
      pointsPossible: 1,
      prompt: 'Fransiya poytaxti nima?',
      translationFallback: true,
    })
    .returning({ id: attempt_questions.id });
  if (!choiceAttemptQuestion || !shortAnswerAttemptQuestion) {
    throw new Error('attempt_questions insert returned no row');
  }
  const choiceAttemptQuestionId = choiceAttemptQuestion.id;
  const shortAnswerAttemptQuestionId = shortAnswerAttemptQuestion.id;

  const snapshotWrites = new AttemptsSnapshotWriteRepository(client);
  await snapshotWrites.insertAttemptQuestionOptions([
    {
      attemptQuestionId: choiceAttemptQuestionId,
      optionId: correctOptionId,
      sortOrder: 0,
      text: 'Toshkent',
      isCorrect: true,
    },
    {
      attemptQuestionId: choiceAttemptQuestionId,
      optionId: wrongOptionId,
      sortOrder: 1,
      text: 'Samarqand',
      isCorrect: false,
    },
  ]);

  await snapshotWrites.insertAttemptQuestionAnswerKeys([
    {
      attemptQuestionId: shortAnswerAttemptQuestionId,
      matchMode: 'exact',
      answerNorm: 'parij',
      answerText: 'Parij',
    },
  ]);

  return {
    testId,
    teacherId,
    studentId,
    bankId: bank.id,
    choiceQuestionId,
    correctOptionId,
    wrongOptionId,
    shortAnswerQuestionId,
    attemptId,
    choiceAttemptQuestionId,
    shortAnswerAttemptQuestionId,
  };
}

/**
 * T6-D fixture: one extra frozen `short_answer` `attempt_question`, with a caller-chosen
 * `matchMode`/key value — for `attempts-short-answer-marking.integration.test.ts`'s
 * exact/contains/regex/timeout matrix, which `seedAttemptsFixture`'s single `exact` key
 * does not cover. Deliberately minimal: no live `question_translations` row (nothing reads
 * `attempt_questions.prompt` in these tests), matching the "broken choice" fixture pattern
 * already used inline in `attempts-grading.integration.test.ts`.
 */
export async function seedShortAnswerAttemptQuestion(
  client: DbClient,
  params: {
    bankId: string;
    teacherId: string;
    attemptId: string;
    sortOrder: number;
    pointsPossible: number;
    matchMode: MatchMode;
    keyValue: string;
  },
): Promise<string> {
  const [question] = await client.db
    .insert(questions)
    .values({
      bankId: params.bankId,
      authorId: params.teacherId,
      type: 'short_answer',
      points: params.pointsPossible,
    })
    .returning({ id: questions.id });
  if (!question) {
    throw new Error('questions insert returned no row');
  }

  const [attemptQuestion] = await client.db
    .insert(attempt_questions)
    .values({
      attemptId: params.attemptId,
      questionId: question.id,
      sortOrder: params.sortOrder,
      pointsPossible: params.pointsPossible,
      prompt: `short-answer marking fixture prompt ${params.sortOrder}`,
    })
    .returning({ id: attempt_questions.id });
  if (!attemptQuestion) {
    throw new Error('attempt_questions insert returned no row');
  }

  const snapshotWrites = new AttemptsSnapshotWriteRepository(client);
  await snapshotWrites.insertAttemptQuestionAnswerKeys([
    {
      attemptQuestionId: attemptQuestion.id,
      matchMode: params.matchMode,
      answerNorm: params.keyValue,
      answerText: params.keyValue,
    },
  ]);

  return attemptQuestion.id;
}

/**
 * T4's fixture: a LIVE question pool + a `tests` row, with no `test_attempts` row of its
 * own — unlike `seedAttemptsFixture` above, which pre-freezes one. `attempts-start.integration.test.ts`
 * (NOT allow-listed — see its own header) calls the real `POST /tests/{testId}/attempts`
 * endpoint against this fixture and asserts on what THAT call produces, so the fixture
 * must leave the freeze undone.
 *
 * Cycles through `questionTypeCycle` (default: `single_choice`/`short_answer`, the
 * original two-type shape) across the pool, one question per slot, so a paper sampled
 * from it exercises the frozen-secret shapes (`attempt_question_options` correctness and
 * `attempt_question_answer_keys`) the seeded types need. Pass all four
 * (`single_choice`/`multi_choice`/`true_false`/`short_answer`) to cover every type in one
 * request — `OPTION_COUNT_BY_TYPE` below is what a caller uses to compute the expected
 * `attempt_question_options` row count without duplicating this fixture's own knowledge of
 * how many options each type gets; `expectedOptionRowCount` on the returned fixture does
 * that arithmetic already, for exactly that purpose.
 */

/** How many options `seedAttemptStartTest` gives each question type. `short_answer` gets
 * zero options and one answer key instead; every other type gets zero answer keys. */
export const OPTION_COUNT_BY_TYPE: Record<QuestionType, number> = {
  single_choice: 2,
  multi_choice: 3,
  true_false: 2,
  short_answer: 0,
};

const DEFAULT_QUESTION_TYPE_CYCLE: QuestionType[] = ['single_choice', 'short_answer'];

export type AttemptStartFixture = {
  testId: string;
  teacherId: string;
  categoryId: string;
  /** Pool question ids, in `test_questions.sort_order`. */
  questionIds: string[];
  /** The type cycle actually used, in the same order as `questionIds` (cycled). */
  questionTypes: QuestionType[];
  /** The frozen `prompt` each pool question gets, same order as `questionIds` — lets a
   * caller identify which live question ended up in (or out of) a sampled paper by its
   * response `prompt`, since the response never echoes the live `questionId` itself. */
  questionPrompts: string[];
  /** Sum of `OPTION_COUNT_BY_TYPE[type]` across `questionTypes` — the expected
   * `attempt_question_options` row count for an attempt sampling the WHOLE pool. */
  expectedOptionRowCount: number;
  /** Count of `short_answer` questions in `questionTypes` — the expected
   * `attempt_question_answer_keys` row count for an attempt sampling the whole pool. */
  expectedAnswerKeyRowCount: number;
};

export type SeedAttemptStartTestParams = {
  /** Unique-ish fragment for emails/bank names across tests in the same suite run. */
  suffix: string;
  /** How many questions to seed into the pool (cycles through `questionTypeCycle`). */
  poolSize: number;
  questionCount: number;
  status?: 'draft' | 'in_review' | 'published';
  timeLimitSeconds?: number | null;
  maxAttempts?: number | null;
  availableFrom?: Date | null;
  availableTo?: Date | null;
  shuffleQuestions?: boolean;
  shuffleOptions?: boolean;
  originalLocale?: LocaleCode;
  /** Defaults to `[single_choice, short_answer]` (the original two-type shape). */
  questionTypeCycle?: QuestionType[];
  /** 0-based pool positions whose `questions.is_active` is set to `false` — for the
   * inactive-question pool-sampling exclusion (owner ruling, 2026-08-08,
   * docs/04-DATA-MODEL.md § 6). Defaults to none. */
  inactiveIndices?: number[];
};

export async function seedAttemptStartTest(
  client: DbClient,
  params: SeedAttemptStartTestParams,
): Promise<AttemptStartFixture> {
  const category = await ensureAnyCategory(client);

  const teacherId = await insertUser(
    client,
    `attempt-start-teacher-${params.suffix}`,
    `attempt-start-teacher-${params.suffix}@example.com`,
  );

  const [bank] = await client.db
    .insert(question_banks)
    .values({ ownerId: teacherId, categoryId: category.id, name: `T4 bank ${params.suffix}` })
    .returning({ id: question_banks.id });
  if (!bank) {
    throw new Error('question_banks insert returned no row');
  }

  const status = params.status ?? 'published';
  const originalLocale = params.originalLocale ?? 'uz';
  const [testRow] = await client.db
    .insert(tests)
    .values({
      authorId: teacherId,
      categoryId: category.id,
      status,
      originalLocale,
      timeLimitSeconds: params.timeLimitSeconds ?? null,
      questionCount: params.questionCount,
      maxAttempts: params.maxAttempts ?? null,
      shuffleQuestions: params.shuffleQuestions ?? true,
      shuffleOptions: params.shuffleOptions ?? true,
      availableFrom: params.availableFrom ?? null,
      availableTo: params.availableTo ?? null,
      publishedAt: status === 'published' ? new Date() : null,
    })
    .returning({ id: tests.id });
  if (!testRow) {
    throw new Error('tests insert returned no row');
  }
  const testId = testRow.id;

  const typeCycle = params.questionTypeCycle ?? DEFAULT_QUESTION_TYPE_CYCLE;
  const inactiveIndices = new Set(params.inactiveIndices ?? []);
  const questionIds: string[] = [];
  const questionTypes: QuestionType[] = [];
  const questionPrompts: string[] = [];

  for (let i = 0; i < params.poolSize; i++) {
    const questionType = typeCycle[i % typeCycle.length]!;
    questionTypes.push(questionType);

    const [question] = await client.db
      .insert(questions)
      .values({
        bankId: bank.id,
        authorId: teacherId,
        type: questionType,
        points: 1,
        isActive: !inactiveIndices.has(i),
      })
      .returning({ id: questions.id });
    if (!question) {
      throw new Error('questions insert returned no row');
    }
    const questionId = question.id;
    questionIds.push(questionId);

    const prompt = `T4 savol ${params.suffix}-${i}`;
    questionPrompts.push(prompt);
    await client.db.insert(question_translations).values({
      questionId,
      locale: originalLocale,
      prompt,
    });

    switch (questionType) {
      case 'single_choice': {
        const [correct] = await client.db
          .insert(question_options)
          .values({ questionId, sortOrder: 0, isCorrect: true })
          .returning({ id: question_options.id });
        const [wrong] = await client.db
          .insert(question_options)
          .values({ questionId, sortOrder: 1, isCorrect: false })
          .returning({ id: question_options.id });
        if (!correct || !wrong) {
          throw new Error('question_options insert returned no row');
        }
        await client.db.insert(question_option_translations).values([
          { optionId: correct.id, locale: originalLocale, text: `To'g'ri ${params.suffix}-${i}` },
          { optionId: wrong.id, locale: originalLocale, text: `Noto'g'ri ${params.suffix}-${i}` },
        ]);
        break;
      }
      case 'multi_choice': {
        const [correctA] = await client.db
          .insert(question_options)
          .values({ questionId, sortOrder: 0, isCorrect: true })
          .returning({ id: question_options.id });
        const [correctB] = await client.db
          .insert(question_options)
          .values({ questionId, sortOrder: 1, isCorrect: true })
          .returning({ id: question_options.id });
        const [wrong] = await client.db
          .insert(question_options)
          .values({ questionId, sortOrder: 2, isCorrect: false })
          .returning({ id: question_options.id });
        if (!correctA || !correctB || !wrong) {
          throw new Error('question_options insert returned no row');
        }
        await client.db.insert(question_option_translations).values([
          {
            optionId: correctA.id,
            locale: originalLocale,
            text: `To'g'ri A ${params.suffix}-${i}`,
          },
          {
            optionId: correctB.id,
            locale: originalLocale,
            text: `To'g'ri B ${params.suffix}-${i}`,
          },
          { optionId: wrong.id, locale: originalLocale, text: `Noto'g'ri ${params.suffix}-${i}` },
        ]);
        break;
      }
      case 'true_false': {
        const [trueOption] = await client.db
          .insert(question_options)
          .values({ questionId, sortOrder: 0, isCorrect: true })
          .returning({ id: question_options.id });
        const [falseOption] = await client.db
          .insert(question_options)
          .values({ questionId, sortOrder: 1, isCorrect: false })
          .returning({ id: question_options.id });
        if (!trueOption || !falseOption) {
          throw new Error('question_options insert returned no row');
        }
        await client.db.insert(question_option_translations).values([
          { optionId: trueOption.id, locale: originalLocale, text: 'Rost' },
          { optionId: falseOption.id, locale: originalLocale, text: "Yolg'on" },
        ]);
        break;
      }
      case 'short_answer': {
        await client.db.insert(short_answer_keys).values({
          questionId,
          matchMode: 'exact',
          answerNorm: `javob${params.suffix}${i}`,
          answerText: `Javob ${params.suffix}-${i}`,
        });
        break;
      }
      default:
        questionType satisfies never;
    }

    await client.db.insert(test_questions).values({ testId, questionId, sortOrder: i });
  }

  const expectedOptionRowCount = questionTypes.reduce(
    (sum, type) => sum + OPTION_COUNT_BY_TYPE[type],
    0,
  );
  const expectedAnswerKeyRowCount = questionTypes.filter((type) => type === 'short_answer').length;

  return {
    testId,
    teacherId,
    categoryId: category.id,
    questionIds,
    questionTypes,
    questionPrompts,
    expectedOptionRowCount,
    expectedAnswerKeyRowCount,
  };
}

export type GradingFixtureQuestionSpec = {
  type: QuestionType;
  pointsPossible: number;
  /** Defaults to the question's index in the input array. Pass it explicitly to make the
   * frozen paper's `sort_order` DIFFER from insertion order — the only way to tell a real
   * `ORDER BY sort_order` apart from Postgres happening to return rows in heap order
   * (review round 3, reviewer 1). */
  sortOrder?: number;
  /** Choice-based types only (`single_choice`/`true_false`/`multi_choice`): correctness
   * per frozen option, in sort order. Ignored for `short_answer`. */
  options?: boolean[];
  /** `short_answer` only. Both are required unless `freezeAnswerKey: false` says the key
   * row is deliberately absent. */
  matchMode?: MatchMode;
  /** The NORMALISED marking key (`answer_norm`) — stored verbatim, so give it already
   * normalised (lower case, unaccented). Marking normalises the STUDENT'S text and
   * compares it to this; it does not normalise this. */
  keyValue?: string;
  /** The READABLE key (`answer_text`) shown in a review, defaulting to `keyValue`. Set it
   * DIFFERENTLY from `keyValue` to tell the two columns apart: a test that leaves them
   * equal cannot detect a read of the marking key where the readable one belongs (T7-A). */
  keyText?: string;
  /** `short_answer` only. `false` freezes the attempt_question with NO key row at all —
   * the short-answer half of a corrupt snapshot, mirroring what `options: []` already
   * expresses for the choice types (review round 3, reviewer 1). */
  freezeAnswerKey?: boolean;
  /** Omit entirely to leave the question UNANSWERED — no `attempt_answers` row at all
   * (docs/04-DATA-MODEL.md § 7, "Unanswered questions get no `attempt_answers` row"). */
  answer?: {
    /** Indexes into `options` the student selected. Choice-based only. */
    selectedOptionIndexes?: number[];
    /** `short_answer` only. `undefined` here still inserts a row with a NULL
     * `text_answer` — pass `null` explicitly for that, or a string (including
     * whitespace-only) for a real answer. */
    textAnswer?: string | null;
  };
};

export type GradingFixtureAttemptQuestion = {
  attemptQuestionId: string;
  /** Frozen option ids, same order as the spec's `options` array. Empty for
   * `short_answer`. */
  optionIds: string[];
};

export type GradingFixture = {
  testId: string;
  attemptId: string;
  studentId: string;
  /** The real `auth_user` row `tests.author_id` (and the question bank's `owner_id`)
   * references — exposed so a caller that needs a valid FK target for something ELSE
   * authored by "a teacher" (P7-T9b: a `learning_paths.author_id`) does not have to insert
   * its own throwaway user just to satisfy a foreign key. */
  teacherId: string;
  /** Same order as the input `questions` array. */
  questions: GradingFixtureAttemptQuestion[];
};

/**
 * T6-E2 fixture: a fresh gradable test + attempt, with a caller-chosen list of frozen
 * questions and (optionally) the student's own recorded answer for each — everything
 * `AttemptsGradingService.gradeAttempt`'s integration suite needs seeded ahead of a real
 * grading run. Added here, not inline in that suite's own test file, for the same reason
 * `seedShortAnswerAttemptQuestion` above was: this file is already on
 * `scripts/guards.sh`'s `secret_column_allowlist` as the module's shared fixture builder,
 * so a NEW fixture shape that legitimately needs to freeze real
 * `attempt_question_options.isCorrect` / `attempt_question_answer_keys.answer_norm`
 * values belongs here, not in a new file the grep guard would then have to be widened to
 * cover.
 *
 * Live `question_options` rows are deliberately NOT created for choice-based questions —
 * `attempt_question_options.optionId` carries no foreign key back to `question_options.id`
 * (`attempts.schema.ts`, `attempt_question_options`'s own header explains why), so a
 * grading test has no reason to seed the live authoring row a frozen option never
 * references. Option ids here are freshly generated (`randomUUID()`), never reused from
 * `question_options`.
 */
export async function seedGradingFixture(
  client: DbClient,
  params: {
    /** Unique-ish fragment for emails/bank names across tests in the same suite run. */
    suffix: string;
    passScorePercent?: string;
    pointsReward?: number;
    /** Defaults to `in_progress`. A non-`in_progress` status seeds `scorePercent`/`passed`
     * too, to satisfy `graded_has_score` on the way in — same as
     * `attempts-grading-write.integration.test.ts`'s own `seedGradableAttempt`. */
    status?: AttemptStatus;
    questions: GradingFixtureQuestionSpec[];
  },
): Promise<GradingFixture> {
  // Review round 4, reviewer 1: `attempt_questions` is unique on (attempt_id, question_id)
  // only, so nothing in the DB stops two questions sharing a sort_order — and `ORDER BY
  // sort_order` with a tie is nondeterministic. A pin built on a tie would go FLAKY rather
  // than fail, so the contradiction is refused here, the one place that can see every spec
  // at once.
  const sortOrders = params.questions
    .map((spec, index) => spec.sortOrder ?? index)
    .sort((a, b) => a - b);
  for (let i = 1; i < sortOrders.length; i++) {
    if (sortOrders[i] === sortOrders[i - 1]) {
      throw new Error(
        `seedGradingFixture: duplicate sortOrder ${sortOrders[i]} — sort order must be unique within an attempt, or ORDER BY sort_order is a tie`,
      );
    }
  }

  const category = await ensureAnyCategory(client);

  const teacherId = await insertUser(
    client,
    `grading-fixture-teacher-${params.suffix}`,
    `grading-fixture-teacher-${params.suffix}@example.com`,
  );
  const studentId = await insertUser(
    client,
    `grading-fixture-student-${params.suffix}`,
    `grading-fixture-student-${params.suffix}@example.com`,
  );

  const [bank] = await client.db
    .insert(question_banks)
    .values({
      ownerId: teacherId,
      categoryId: category.id,
      name: `T6-E2 grading fixture bank ${params.suffix}`,
    })
    .returning({ id: question_banks.id });
  if (!bank) {
    throw new Error('question_banks insert returned no row');
  }

  const pointsPossible = params.questions.reduce((sum, q) => sum + q.pointsPossible, 0);

  const [testRow] = await client.db
    .insert(tests)
    .values({
      authorId: teacherId,
      categoryId: category.id,
      originalLocale: 'uz',
      questionCount: params.questions.length,
      passScorePercent: params.passScorePercent ?? '60.00',
      pointsReward: params.pointsReward ?? 10,
    })
    .returning({ id: tests.id });
  if (!testRow) {
    throw new Error('tests insert returned no row');
  }
  const testId = testRow.id;

  const status = params.status ?? 'in_progress';
  const [attempt] = await client.db
    .insert(test_attempts)
    .values({
      testId,
      userId: studentId,
      attemptNo: 1,
      status,
      locale: 'uz',
      pointsPossible,
      ...(status !== 'in_progress' ? { scorePercent: '0.00', passed: false } : {}),
    })
    .returning({ id: test_attempts.id });
  if (!attempt) {
    throw new Error('test_attempts insert returned no row');
  }
  const attemptId = attempt.id;

  const snapshotWrites = new AttemptsSnapshotWriteRepository(client);
  const resultQuestions: GradingFixtureAttemptQuestion[] = [];

  for (let index = 0; index < params.questions.length; index++) {
    const spec = params.questions[index]!;

    const [question] = await client.db
      .insert(questions)
      .values({
        bankId: bank.id,
        authorId: teacherId,
        type: spec.type,
        points: spec.pointsPossible,
      })
      .returning({ id: questions.id });
    if (!question) {
      throw new Error('questions insert returned no row');
    }

    const [attemptQuestion] = await client.db
      .insert(attempt_questions)
      .values({
        attemptId,
        questionId: question.id,
        sortOrder: spec.sortOrder ?? index,
        pointsPossible: spec.pointsPossible,
        prompt: `grading fixture ${params.suffix} question ${index}`,
      })
      .returning({ id: attempt_questions.id });
    if (!attemptQuestion) {
      throw new Error('attempt_questions insert returned no row');
    }
    const attemptQuestionId = attemptQuestion.id;

    let optionIds: string[] = [];
    if (spec.freezeAnswerKey !== undefined && spec.type !== 'short_answer') {
      throw new Error(
        `seedGradingFixture: question ${index} is ${spec.type}, which has no answer key — freezeAnswerKey applies to short_answer only`,
      );
    }

    if (spec.type === 'short_answer') {
      if (spec.freezeAnswerKey === false) {
        // Deliberately no key row — the caller is building a corrupt snapshot. Review
        // round 4, BOTH reviewers: this branch used to win outright, so a spec that also
        // supplied matchMode/keyValue got a keyless fixture with no complaint. Silently
        // ignoring half a spec is how a LATER test passes for the wrong reason, so the
        // contradiction is refused instead of resolved.
        if (
          spec.matchMode !== undefined ||
          spec.keyValue !== undefined ||
          spec.keyText !== undefined
        ) {
          throw new Error(
            `seedGradingFixture: question ${index} sets freezeAnswerKey: false but also supplies matchMode/keyValue/keyText — say one or the other`,
          );
        }
      } else if (spec.matchMode === undefined || spec.keyValue === undefined) {
        throw new Error(
          `seedGradingFixture: question ${index} is short_answer but has no matchMode/keyValue`,
        );
      } else {
        await snapshotWrites.insertAttemptQuestionAnswerKeys([
          {
            attemptQuestionId,
            matchMode: spec.matchMode,
            answerNorm: spec.keyValue,
            answerText: spec.keyText ?? spec.keyValue,
          },
        ]);
      }
    } else {
      if (!spec.options) {
        throw new Error(`seedGradingFixture: question ${index} (${spec.type}) has no options`);
      }
      optionIds = spec.options.map(() => randomUUID());
      await snapshotWrites.insertAttemptQuestionOptions(
        spec.options.map((isCorrect, optionIndex) => ({
          attemptQuestionId,
          optionId: optionIds[optionIndex]!,
          sortOrder: optionIndex,
          text: `option ${optionIndex}`,
          isCorrect,
        })),
      );
    }

    if (spec.answer !== undefined) {
      await client.db.insert(attempt_answers).values({
        attemptId,
        attemptQuestionId,
        selectedOptionIds: (spec.answer.selectedOptionIndexes ?? []).map(
          (optionIndex) => optionIds[optionIndex]!,
        ),
        textAnswer: spec.answer.textAnswer ?? null,
      });
    }

    resultQuestions.push({ attemptQuestionId, optionIds });
  }

  return { testId, attemptId, studentId, teacherId, questions: resultQuestions };
}

/**
 * Seeds a live `question_translations` explanation for one frozen attempt_question, for the
 * T7-A reveal-gate tests.
 *
 * It lives HERE rather than in that suite because `question_translations` is one of
 * `scripts/guards.sh`'s protected tables: naming it in the test file would revoke that
 * file's token-scoped exemption (which it holds only for the student's own `isCorrect`),
 * and the fix for that is never to widen the allow-list. This file is already on
 * `secret_column_allowlist` as the module's shared fixture builder — exactly the case its
 * own header describes.
 *
 * The live `questionId` is looked up from the frozen row so callers pass only what they
 * already have.
 */
export async function seedQuestionExplanation(
  client: DbClient,
  params: { attemptQuestionId: string; locale: LocaleCode; explanation: string },
): Promise<void> {
  const [row] = await client.db
    .select({ questionId: attempt_questions.questionId })
    .from(attempt_questions)
    .where(eq(attempt_questions.id, params.attemptQuestionId));
  if (!row) {
    throw new Error(`seedQuestionExplanation: no attempt_question ${params.attemptQuestionId}`);
  }

  await client.db
    .insert(question_translations)
    .values({
      questionId: row.questionId,
      locale: params.locale,
      // Never what a review shows — the frozen `attempt_questions.prompt` is. Deliberately
      // distinct text so a read of the LIVE prompt would be visible in an assertion.
      prompt: 'live prompt — a review must never show this',
      explanation: params.explanation,
    })
    .onConflictDoUpdate({
      target: [question_translations.questionId, question_translations.locale],
      set: { explanation: params.explanation },
    });
}

/**
 * T7 — a REAL `AttemptsPostGradingService` over real Postgres, for the submit/sweep
 * Testcontainers suites that hand-construct their services (`attempts-submit.service.
 * integration.test.ts`, `attempts-sweep.integration.test.ts`) rather than boot the whole
 * `AppModule`. Shared here instead of duplicated in both files.
 *
 * `CertificatesService`'s `CertificatesIdempotencyService` (needs a real `ioredis` client)
 * and `CertificateStorageService` (needs a real MinIO client) dependencies are stubbed
 * rather than constructed for real: `issueForAttempt`, the only method this task calls,
 * never reaches either one (it is the auto-issue path; idempotency is the `(user_id,
 * test_id, attempt_id)` DB unique, and storage is only touched by `download()`).
 * Constructing them for real would mean standing up Redis/MinIO clients this suite has no
 * other reason to need. `AuthzService` IS constructed for real — it is a one-line query
 * wrapper with no external dependency of its own, so there is no reason to stub it, even
 * though `issueForAttempt` does not call it either. `CertificateRenderQueueService` IS
 * reached (via `enqueueRenderBestEffort` on success) and is stubbed to a no-op
 * `enqueueRender` rather than constructed for real, for the same reason as the other two:
 * no other reason for this suite to open a real Redis connection.
 *
 * `scoringRebuildQueue`/`leaderboardQueue` default to no-op stubs — these suites assert
 * DB rows (`user_badges`, `certificates`, `point_events`), not BullMQ enqueue calls, and
 * standing up a real `Queue` here would need a real Redis connection this fixture has no
 * other reason to open. A caller that DOES want to assert an enqueue call passes its own
 * spy.
 *
 * `pathsRepository` (P7-T9b) defaults to a REAL `PathsRepository(client)` — unlike the
 * two queue stubs above, it needs no external service (same reason `badgesRepository`
 * below is real, not stubbed), so suites that want to assert `learning_path_completions`
 * rows get real behaviour for free without passing anything.
 */
export function buildRealPostGradingService(
  client: DbClient,
  scoringRebuildQueue?: ScoringRebuildQueueService,
  leaderboardQueue?: LeaderboardQueueService,
  pathsRepository?: PathsRepository,
): AttemptsPostGradingService {
  const reviewRepository = new AttemptsReviewReadRepository(client);
  const badgesEvaluationService = new BadgesEvaluationService(client, new BadgesRepository(client));
  const certificatesService = new CertificatesService(
    new CertificatesRepository(client),
    {} as never, // CertificatesIdempotencyService — unreachable through issueForAttempt
    {} as never, // CertificateStorageService — unreachable through issueForAttempt
    new AuthzService(client),
    // CertificateRenderQueueService — issueForAttempt DOES reach this, via
    // enqueueRenderBestEffort. A real Queue would need a real Redis connection this
    // fixture has no other reason to open, so stub only the one method it calls.
    { enqueueRender: async () => undefined } as unknown as CertificateRenderQueueService,
  );
  const rebuildQueue =
    scoringRebuildQueue ??
    ({ enqueueUserRebuild: async () => undefined } as unknown as ScoringRebuildQueueService);
  const materialiseQueue =
    leaderboardQueue ??
    ({ enqueueDebouncedMaterialise: async () => undefined } as unknown as LeaderboardQueueService);
  return new AttemptsPostGradingService(
    reviewRepository,
    badgesEvaluationService,
    certificatesService,
    rebuildQueue,
    materialiseQueue,
    pathsRepository ?? new PathsRepository(client),
  );
}
