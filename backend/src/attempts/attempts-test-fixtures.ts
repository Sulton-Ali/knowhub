import type { DbClient } from '../db/client';
import { auth_user } from '../db/schema/auth.schema';
import {
  question_banks,
  question_option_translations,
  question_options,
  question_translations,
  questions,
  short_answer_keys,
  tests,
} from '../db/schema/assessment.schema';
import { attempt_questions, test_attempts } from '../db/schema/attempts.schema';
import { categories } from '../db/schema/taxonomy.schema';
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
  choiceQuestionId: string;
  correctOptionId: string;
  wrongOptionId: string;
  shortAnswerQuestionId: string;
  attemptId: string;
  choiceAttemptQuestionId: string;
  shortAnswerAttemptQuestionId: string;
};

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
  const [category] = await client.db.select({ id: categories.id }).from(categories).limit(1);
  if (!category) {
    throw new Error('seed category missing');
  }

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
    choiceQuestionId,
    correctOptionId,
    wrongOptionId,
    shortAnswerQuestionId,
    attemptId,
    choiceAttemptQuestionId,
    shortAnswerAttemptQuestionId,
  };
}
