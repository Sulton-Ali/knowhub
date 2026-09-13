import { and, eq } from 'drizzle-orm';

import { CertificatesRepository } from '../certificates/certificates.repository';
import type { DbClient } from './client';
import {
  question_option_translations,
  question_options,
  question_translations,
  test_translations,
} from './schema/assessment.schema';
import {
  attempt_answers,
  attempt_question_options,
  attempt_questions,
  test_attempts,
} from './schema/attempts.schema';
import { badges, user_badges } from './schema/badges.schema';
import { point_events } from './schema/scoring.schema';
import type { DemoAccounts } from './seed-demo-accounts';
import type { DemoTests } from './seed-demo-tests';

type FrozenOption = { id: string; sortOrder: number; text: string; isCorrect: boolean };

/** Loads a `single_choice` question's uz prompt + its two frozen-shape options — the same
 * "attempt start" freeze `docs/04-DATA-MODEL.md` § 7 documents, reproduced here directly
 * with Drizzle rather than through the (unbuilt) attempt-start service, since this script
 * has no HTTP layer to drive. */
async function loadQuestionForFreeze(
  client: DbClient,
  questionId: string,
): Promise<{ prompt: string; options: FrozenOption[] }> {
  const [translation] = await client.db
    .select({ prompt: question_translations.prompt })
    .from(question_translations)
    .where(
      and(eq(question_translations.questionId, questionId), eq(question_translations.locale, 'uz')),
    )
    .limit(1);
  if (!translation) {
    throw new Error(`seedDemoAttempts: missing uz prompt for question ${questionId}`);
  }

  const optionRows = await client.db
    .select({
      id: question_options.id,
      sortOrder: question_options.sortOrder,
      isCorrect: question_options.isCorrect,
    })
    .from(question_options)
    .where(eq(question_options.questionId, questionId))
    .orderBy(question_options.sortOrder);

  const options: FrozenOption[] = [];
  for (const option of optionRows) {
    const [text] = await client.db
      .select({ text: question_option_translations.text })
      .from(question_option_translations)
      .where(
        and(
          eq(question_option_translations.optionId, option.id),
          eq(question_option_translations.locale, 'uz'),
        ),
      )
      .limit(1);
    if (!text) {
      throw new Error(`seedDemoAttempts: missing uz option text for option ${option.id}`);
    }
    options.push({
      id: option.id,
      sortOrder: option.sortOrder,
      text: text.text,
      isCorrect: option.isCorrect,
    });
  }
  return { prompt: translation.prompt, options };
}

type AttemptOutcome = { attemptId: string; passed: boolean };

/**
 * Freezes a full `test_attempts` paper directly against the schema (`attempt_questions` /
 * `attempt_question_options` / `attempt_answers`), the same frozen shape
 * `docs/04-DATA-MODEL.md` § 7 requires of the real attempt-start/grading services —
 * reproduced here because this seed script has no HTTP/service layer to drive those
 * flows through. Every question is `single_choice`, so scoring is all-or-nothing
 * (§ 7's rule for `single_choice`/`true_false`/`short_answer`): `correctCount` answers
 * score `1` point each, everything else scores `0`.
 */
async function freezeSingleChoiceAttempt(
  client: DbClient,
  params: {
    testId: string;
    userId: string;
    attemptNo: number;
    questionIds: string[];
    correctCount: number;
    passScorePercent: number;
    startedAt: Date;
    submittedAt: Date;
  },
): Promise<AttemptOutcome> {
  const pointsPossible = params.questionIds.length;
  const pointsAwarded = params.correctCount;
  const scorePercent = ((pointsAwarded * 100) / pointsPossible).toFixed(2);
  const passed = Number(scorePercent) >= params.passScorePercent;

  const [attempt] = await client.db
    .insert(test_attempts)
    .values({
      testId: params.testId,
      userId: params.userId,
      attemptNo: params.attemptNo,
      status: 'submitted',
      locale: 'uz',
      startedAt: params.startedAt,
      deadlineAt: new Date(params.startedAt.getTime() + 30 * 60 * 1000),
      submittedAt: params.submittedAt,
      gradedAt: params.submittedAt,
      pointsPossible,
      pointsAwarded,
      scorePercent,
      passed,
    })
    .returning();
  if (!attempt) {
    throw new Error('seedDemoAttempts: test_attempts insert returned no row');
  }

  for (const [index, questionId] of params.questionIds.entries()) {
    const { prompt, options } = await loadQuestionForFreeze(client, questionId);

    const [attemptQuestion] = await client.db
      .insert(attempt_questions)
      .values({
        attemptId: attempt.id,
        questionId,
        sortOrder: index,
        pointsPossible: 1,
        prompt,
        translationFallback: false,
      })
      .returning();
    if (!attemptQuestion) {
      throw new Error('seedDemoAttempts: attempt_questions insert returned no row');
    }

    for (const option of options) {
      await client.db.insert(attempt_question_options).values({
        attemptQuestionId: attemptQuestion.id,
        optionId: option.id,
        sortOrder: option.sortOrder,
        text: option.text,
        isCorrect: option.isCorrect,
      });
    }

    const isThisOneCorrect = index < params.correctCount;
    const correctOption = options.find((option) => option.isCorrect);
    const wrongOption = options.find((option) => !option.isCorrect);
    const chosen = isThisOneCorrect ? correctOption : wrongOption;
    if (!chosen) {
      throw new Error(`seedDemoAttempts: question ${questionId} missing a correct/wrong option`);
    }

    await client.db.insert(attempt_answers).values({
      attemptId: attempt.id,
      attemptQuestionId: attemptQuestion.id,
      selectedOptionIds: [chosen.id],
      isCorrect: isThisOneCorrect,
      pointsAwarded: isThisOneCorrect ? 1 : 0,
      answeredAt: params.startedAt,
    });
  }

  return { attemptId: attempt.id, passed };
}

/** `first-pass` — the only automatic badge this seed evaluates (rule `tests_passed >= 1`,
 * satisfied the moment `student@` has one passing attempt). Reproducing the full
 * `evaluateBadgesForUser` fixpoint (`docs/04-DATA-MODEL.md` § 8) is out of scope for a
 * seed script; this is a direct, documented equivalent for exactly the one badge the
 * demo data needs. */
async function awardFirstPassBadge(client: DbClient, userId: string): Promise<void> {
  const [badge] = await client.db
    .select()
    .from(badges)
    .where(eq(badges.slug, 'first-pass'))
    .limit(1);
  if (!badge) {
    throw new Error('seedDemoAttempts: badge "first-pass" missing — run db:seed first');
  }

  await client.db
    .insert(user_badges)
    .values({ userId, badgeId: badge.id, awardedBy: null, reason: null })
    .onConflictDoNothing({ target: [user_badges.userId, user_badges.badgeId] });

  if (badge.pointsReward > 0) {
    await client.db
      .insert(point_events)
      .values({
        userId,
        sourceType: 'badge',
        sourceId: badge.id,
        points: badge.pointsReward,
        reason: null,
      })
      .onConflictDoNothing();
  }
}

const LEADERBOARD_POINTS = [500, 350, 220, 90];

export async function seedDemoAttempts(
  client: DbClient,
  accounts: DemoAccounts,
  tests: DemoTests,
  leaderboardFillerIds: string[],
): Promise<void> {
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const certQuestionIds = tests.certTestQuestionIds.slice(0, 10);

  // Attempt 1 — failed (4/10 = 40%, below the 70% pass score).
  await freezeSingleChoiceAttempt(client, {
    testId: tests.certTest.id,
    userId: accounts.student.userId,
    attemptNo: 1,
    questionIds: certQuestionIds,
    correctCount: 4,
    passScorePercent: 70,
    startedAt: new Date(now - 6 * day),
    submittedAt: new Date(now - 6 * day + 20 * 60 * 1000),
  });

  // Attempt 2 — passed (8/10 = 80%).
  const passedAttempt = await freezeSingleChoiceAttempt(client, {
    testId: tests.certTest.id,
    userId: accounts.student.userId,
    attemptNo: 2,
    questionIds: certQuestionIds,
    correctCount: 8,
    passScorePercent: 70,
    startedAt: new Date(now - 2 * day),
    submittedAt: new Date(now - 2 * day + 18 * 60 * 1000),
  });

  await client.db
    .insert(point_events)
    .values({
      userId: accounts.student.userId,
      sourceType: 'test_attempt',
      sourceId: passedAttempt.attemptId,
      points: tests.certTest.pointsReward,
      reason: null,
    })
    .onConflictDoNothing();

  await awardFirstPassBadge(client, accounts.student.userId);

  // --- Certificate for the passing attempt ---
  const certificatesRepo = new CertificatesRepository(client);
  const [holderName, issuerName] = await Promise.all([
    certificatesRepo.findDisplayName(accounts.student.userId),
    certificatesRepo.findDisplayName(accounts.teacher.userId),
  ]);
  const [titleRow] = await client.db
    .select({ title: test_translations.title })
    .from(test_translations)
    .where(and(eq(test_translations.testId, tests.certTest.id), eq(test_translations.locale, 'uz')))
    .limit(1);
  if (!holderName || !issuerName || !titleRow || !tests.certTest.certificateTemplateId) {
    throw new Error('seedDemoAttempts: missing data to issue the demo certificate');
  }
  const [attemptRow] = await client.db
    .select({ scorePercent: test_attempts.scorePercent })
    .from(test_attempts)
    .where(eq(test_attempts.id, passedAttempt.attemptId))
    .limit(1);

  await certificatesRepo.insertForAttempt({
    userId: accounts.student.userId,
    testId: tests.certTest.id,
    attemptId: passedAttempt.attemptId,
    issuedBy: accounts.teacher.userId,
    templateId: tests.certTest.certificateTemplateId,
    holderName,
    titleSnapshot: titleRow.title,
    issuerName,
    scorePercent: attemptRow?.scorePercent ?? null,
    expiresAt: null,
  });

  // --- Leaderboard filler point_events (student2@/unverified@ stay untouched — no activity) ---
  for (const [index, userId] of leaderboardFillerIds.entries()) {
    await client.db
      .insert(point_events)
      .values({
        userId,
        sourceType: 'manual_grant',
        sourceId: null,
        points: LEADERBOARD_POINTS[index] ?? 50,
        reason: 'Demo seed: leaderboard filler',
      })
      .onConflictDoNothing();
  }
}
