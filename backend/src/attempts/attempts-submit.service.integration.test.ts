import { randomUUID } from 'node:crypto';
import path from 'node:path';

import type { ConfigService } from '@nestjs/config';
import { and, eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { ErrorCode } from '@knowhub/contracts';

import type { Env } from '../config/env.schema';
import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { tests, test_translations } from '../db/schema/assessment.schema';
import { test_attempts } from '../db/schema/attempts.schema';
import { user_badges } from '../db/schema/badges.schema';
import { certificate_templates, certificates } from '../db/schema/certificates.schema';
import {
  learning_path_completions,
  learning_path_items,
  learning_paths,
  learning_path_translations,
} from '../db/schema/paths.schema';
import { point_events } from '../db/schema/scoring.schema';
import { categories } from '../db/schema/taxonomy.schema';
import type { ScoringRebuildQueueService } from '../scoring/scoring-rebuild-queue.service';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { AttemptsGradingReadRepository } from './attempts-grading-read.repository';
import { AttemptsGradingWriteRepository } from './attempts-grading-write.repository';
import { AttemptsGradingRepository } from './attempts-grading.repository';
import { AttemptsGradingService } from './attempts-grading.service';
import { AttemptsMarkingService } from './attempts-marking.service';
import { AttemptsReviewReadRepository } from './attempts-review-read.repository';
import { AttemptsShortAnswerMarkingRepository } from './attempts-short-answer-marking.repository';
import { AttemptsSubmitService } from './attempts-submit.service';
import {
  buildRealPostGradingService,
  insertUser,
  seedGradingFixture,
  seedQuestionExplanation,
  type GradingFixtureQuestionSpec,
} from './attempts-test-fixtures';

/** Answers only the one key `gradeAttempt` reads; throws on any other. */
function graceConfig(graceSeconds: number): ConfigService<Env, true> {
  return {
    get(key: string) {
      if (key !== 'ATTEMPT_SUBMIT_GRACE_SECONDS') {
        throw new Error(`graceConfig: unexpected config key ${key}`);
      }
      return graceSeconds;
    },
  } as unknown as ConfigService<Env, true>;
}

const DEFAULT_GRACE_SECONDS = 10;

/**
 * T7-A — `AttemptsSubmitService.submit` against real Postgres: the submit-precedence table,
 * the response body, and the reveal gate over `review[]`.
 *
 * The reveal gate is the part that carries answer-secrecy weight (AGENTS.md hard rule 3 /
 * ADR-007), so every one of its three settings is exercised here, including the
 * `after_test_closes` + `available_to IS NULL` case docs/05-API.md calls out by name as the
 * one that must NOT reveal.
 */
describe('AttemptsSubmitService.submit (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let service: AttemptsSubmitService | undefined;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    client = createDbClient(infra.env.DATABASE_URL);
    await migrate(client.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await seedDatabase(client);

    service = buildService(client, DEFAULT_GRACE_SECONDS);
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  function buildService(
    dbClient: DbClient,
    graceSeconds: number,
    scoringRebuildQueue?: ScoringRebuildQueueService,
  ): AttemptsSubmitService {
    const gradingRepository = new AttemptsGradingRepository(dbClient);
    return new AttemptsSubmitService(
      new AttemptsGradingService(
        dbClient,
        new AttemptsGradingWriteRepository(),
        new AttemptsGradingReadRepository(),
        gradingRepository,
        new AttemptsMarkingService(new AttemptsShortAnswerMarkingRepository()),
        graceConfig(graceSeconds),
      ),
      new AttemptsReviewReadRepository(dbClient),
      gradingRepository,
      buildRealPostGradingService(dbClient, scoringRebuildQueue),
    );
  }

  /** T7: makes `fixture.testId` a certificate-granting test — `seedGradingFixture` never
   * sets `grants_certificate` (it predates certificates), so this adds exactly the three
   * things `CertificatesService#issueForAttempt` needs: a template, the flag itself, and a
   * `test_translations` title to snapshot. Built locally rather than imported from
   * `certificates/certificates-test-fixtures.ts` (which does something similar but
   * hardcodes `passed: true` directly, bypassing the real grading this file exists to
   * exercise) — this task's file scope is `backend/src/attempts/**` only. */
  async function grantCertificate(
    db: DbClient['db'],
    testId: string,
    suffix: string,
  ): Promise<void> {
    const [template] = await db
      .insert(certificate_templates)
      .values({ name: `T7 fixture template ${suffix}`, layout: {}, isSystem: false })
      .returning({ id: certificate_templates.id });
    if (!template) {
      throw new Error('certificate_templates insert returned no row');
    }
    await db
      .update(tests)
      .set({ grantsCertificate: true, certificateTemplateId: template.id })
      .where(eq(tests.id, testId));
    await db.insert(test_translations).values({
      testId,
      locale: 'uz',
      title: `T7 certificate fixture title ${suffix}`,
      slug: `t7-certificate-fixture-${suffix}`,
    });
  }

  /**
   * P7-T9b fixture: a `learning_paths` row at the given `status` with ONE `test`-type
   * `learning_path_items` row targeting `testId`. `teacherId` doubles as `author_id` (the
   * grading fixture's teacher already exists as a real `auth_user` row, so no extra
   * insert is needed just to satisfy the FK). Returns the item id so a test can assert
   * `learning_path_completions` against it directly.
   */
  async function seedTestPathItem(
    db: DbClient['db'],
    params: { teacherId: string; testId: string; suffix: string; status?: 'draft' | 'published' },
  ): Promise<{ pathId: string; itemId: string }> {
    const [category] = await db.select({ id: categories.id }).from(categories).limit(1);
    if (!category) {
      throw new Error('seed category missing');
    }
    const status = params.status ?? 'published';
    const [pathRow] = await db
      .insert(learning_paths)
      .values({
        authorId: params.teacherId,
        categoryId: category.id,
        status,
        publishedAt: status === 'published' ? new Date() : null,
      })
      .returning({ id: learning_paths.id });
    if (!pathRow) {
      throw new Error('learning_paths insert returned no row');
    }
    await db.insert(learning_path_translations).values({
      pathId: pathRow.id,
      locale: 'uz',
      title: `P7-T9b path ${params.suffix}`,
      slug: `p7-t9b-path-${params.suffix}`,
    });
    const [itemRow] = await db
      .insert(learning_path_items)
      .values({
        pathId: pathRow.id,
        sortOrder: 0,
        itemType: 'test',
        testId: params.testId,
        isRequired: true,
      })
      .returning({ id: learning_path_items.id });
    if (!itemRow) {
      throw new Error('learning_path_items insert returned no row');
    }
    return { pathId: pathRow.id, itemId: itemRow.id };
  }

  function ready(): { db: DbClient['db']; dbClient: DbClient; svc: AttemptsSubmitService } {
    if (!client || !service) {
      throw new Error('fixture not ready — a test ran without checking dockerAvailable first');
    }
    return { db: client.db, dbClient: client, svc: service };
  }

  /** `deadline_after_start` forbids a deadline before the attempt's own start, so the start
   * moves with it — the same constraint the grading timing tests respect. */
  async function setDeadline(
    db: DbClient['db'],
    attemptId: string,
    deadlineAt: Date | null,
  ): Promise<void> {
    await db
      .update(test_attempts)
      .set({
        deadlineAt,
        ...(deadlineAt !== null
          ? { startedAt: new Date(deadlineAt.getTime() - 60 * 60 * 1000) }
          : {}),
      })
      .where(eq(test_attempts.id, attemptId));
  }

  async function setReveal(
    db: DbClient['db'],
    testId: string,
    revealAnswers: 'never' | 'after_submit' | 'after_test_closes',
    availableTo: Date | null = null,
  ): Promise<void> {
    await db.update(tests).set({ revealAnswers, availableTo }).where(eq(tests.id, testId));
  }

  const MIXED_PAPER: GradingFixtureQuestionSpec[] = [
    {
      type: 'single_choice',
      pointsPossible: 10,
      options: [true, false],
      answer: { selectedOptionIndexes: [0] }, // correct -> 10
      sortOrder: 0,
    },
    {
      type: 'short_answer',
      pointsPossible: 5,
      matchMode: 'exact',
      // Three DISTINCT values on purpose: the marking key is normalised ('parij'), the
      // readable key is not ('Parij'), and the student typed a third form. Returning the
      // normalised marking key where the readable one belongs is therefore visible in the
      // assertion, which it would not be if the fixture left the two columns equal.
      keyValue: 'parij',
      keyText: 'Parij',
      answer: { textAnswer: 'PARIJ' }, // normalises to 'parij' -> match -> 5
      sortOrder: 1,
    },
    {
      type: 'single_choice',
      pointsPossible: 5,
      options: [true, false],
      // No `answer` at all — the unanswered case.
      sortOrder: 2,
    },
  ];

  it('row 5: an on-time submit grades and returns the full body, with review covering answered, short-answer and unanswered questions', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-row5',
      passScorePercent: '50.00',
      pointsReward: 12,
      questions: MIXED_PAPER,
    });
    await setReveal(db, fixture.testId, 'after_submit');
    await seedQuestionExplanation(dbClient, {
      attemptQuestionId: fixture.questions[0]!.attemptQuestionId,
      locale: 'uz',
      explanation: 'chunki shunday',
    });

    const result = await svc.submit(fixture.studentId, fixture.attemptId);
    expect(result.outcome).toBe('graded');
    if (result.outcome !== 'graded') {
      throw new Error('unreachable');
    }

    // 15 of 20 -> 75.00, stored as numeric(5,2) and surfaced as a NUMBER by the contract.
    expect(result.body).toMatchObject({
      attemptId: fixture.attemptId,
      status: 'submitted',
      scorePercent: 75,
      pointsAwarded: 15,
      pointsPossible: 20,
      passed: true,
      pointsEarned: 12,
    });
    // `MIXED_PAPER`'s test never sets `grants_certificate` — the ordinary case for most
    // tests — so `certificateCode` stays absent (acceptance 3: a non-certificate test).
    expect(result.body.certificateCode).toBeUndefined();
    // This IS this fresh student's first ever pass, so `first-pass` (docs/db/seed-badges.ts)
    // is genuinely awarded here — T7's badge wiring is exercised by every passing fixture
    // in this file, not only the ones that name it, because `seedGradingFixture` always
    // mints a brand-new student. The name is 'uz' because `insertUser` writes no
    // `user_profiles` row, so `findProfileLocale` falls back to `'uz'`.
    expect(result.body.newBadges).toEqual([{ slug: 'first-pass', name: "Birinchi g'alaba" }]);

    expect(result.body.review).toHaveLength(3);
    const [choice, shortAnswer, unanswered] = result.body.review;

    expect(choice).toMatchObject({
      attemptQuestionId: fixture.questions[0]!.attemptQuestionId,
      // The FROZEN `attempt_questions.prompt`, never a live read of the authoring
      // translation table — `seedQuestionExplanation` above wrote a live row for this exact
      // question with deliberately distinct text ('live prompt — a review must never show
      // this'), so a review that read the live table instead of the frozen one would show
      // that text here, not this one (review round 1, MAJOR 1).
      prompt: 'grading fixture submit-row5 question 0',
      yourAnswer: [fixture.questions[0]!.optionIds[0]],
      correctAnswer: [fixture.questions[0]!.optionIds[0]],
      isCorrect: true,
      pointsAwarded: 10,
      explanation: 'chunki shunday',
    });

    // The READABLE key, never the normalised marking one — the student typed 'PARIJ', the
    // marking key is 'parij' and the teacher's answer is 'Parij'. Showing the marking form
    // would display a mangled version of the teacher's answer as if it were the answer
    // (docs/04-DATA-MODEL.md § 6).
    expect(shortAnswer).toMatchObject({
      prompt: 'grading fixture submit-row5 question 1',
      yourAnswer: ['PARIJ'],
      correctAnswer: ['Parij'],
      isCorrect: true,
      pointsAwarded: 5,
    });

    // Never answered: no `attempt_answers` row exists, so this comes from the paper alone.
    expect(unanswered).toMatchObject({
      prompt: 'grading fixture submit-row5 question 2',
      yourAnswer: [],
      isCorrect: false,
      pointsAwarded: 0,
    });
  });

  it("a multi_choice question's review shows every correct option, not just the first (review round 1, MAJOR 3)", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    // `MIXED_PAPER` is two `single_choice` plus one `short_answer` — never a `multi_choice`
    // question, so a `correctAnswer` truncated to its first entry would still pass every
    // other test in this file. A separate, purpose-built fixture is the only way to put a
    // multi-correct question on the review path at all.
    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-multi-choice',
      passScorePercent: '50.00',
      pointsReward: 4,
      questions: [
        {
          type: 'multi_choice',
          pointsPossible: 10,
          options: [true, true, false],
          answer: { selectedOptionIndexes: [0, 1] },
          sortOrder: 0,
        },
      ],
    });
    await setReveal(db, fixture.testId, 'after_submit');

    const result = await svc.submit(fixture.studentId, fixture.attemptId);
    if (result.outcome !== 'graded') {
      throw new Error('unreachable');
    }

    // `findReviewCorrectAnswers` issues no `ORDER BY` over the frozen options, so the two
    // correct ids can come back in either order — only membership and count are pinned.
    expect(result.body.review[0]?.correctAnswer).toHaveLength(2);
    expect(result.body.review[0]?.correctAnswer).toEqual(
      expect.arrayContaining([
        fixture.questions[0]!.optionIds[0],
        fixture.questions[0]!.optionIds[1],
      ]),
    );
  });

  it('row 2: a replay returns the same body, reports the ORIGINAL pointsEarned, and awards nothing more', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient } = ready();

    // A spy on `enqueueUserRebuild`, the same mechanism "T7 acceptance 1+4" below uses —
    // it only fires from inside `AttemptsPostGradingService.runAfterFreshPass`, so a call
    // count of 1 (not 2) after two `submit`s directly proves the post-grading chain,
    // badge evaluation included, did not re-run on the replay. The row-count assertion
    // below it is necessary but not sufficient on its own: it would still pass if
    // `isFreshGrade`'s gate were dropped, because `BadgesEvaluationService` is a fixpoint
    // that no-ops on an already-awarded badge.
    const scoringRebuildQueue: ScoringRebuildQueueService = {
      enqueueUserRebuild: vi.fn(async () => undefined),
      enqueueFullRebuild: vi.fn(),
      ensureScheduledFullRebuild: vi.fn(),
    } as unknown as ScoringRebuildQueueService;
    const svc = buildService(dbClient, DEFAULT_GRACE_SECONDS, scoringRebuildQueue);

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-replay',
      passScorePercent: '50.00',
      pointsReward: 9,
      questions: MIXED_PAPER,
    });
    await setReveal(db, fixture.testId, 'after_submit');

    const first = await svc.submit(fixture.studentId, fixture.attemptId);
    const second = await svc.submit(fixture.studentId, fixture.attemptId);

    if (first.outcome !== 'graded' || second.outcome !== 'graded') {
      throw new Error('unreachable');
    }
    // T7: `newBadges` is the ONE field a replay is not required to reproduce — this IS
    // this fresh student's first pass, so `first-pass` lands on the FIRST call only
    // (docs/05-API.md's replay ruling, dated 2026-08-29). Every other field must still
    // match exactly, so the comparison below is `toEqual(first)` with `newBadges`
    // stripped from BOTH sides rather than a full-object `toEqual`.
    expect(first.body.newBadges).toEqual([{ slug: 'first-pass', name: "Birinchi g'alaba" }]);
    expect(second.body.newBadges).toEqual([]);
    expect(second.body).toEqual({ ...first.body, newBadges: second.body.newBadges });

    // The load-bearing assertion: `gradeAttempt` awards nothing on the replay, so a
    // `pointsEarned` taken from the grading call would be 0 here instead of 9 —
    // `findAwardedPoints` has to read the ORIGINAL award back off the ledger. Its three
    // filters (`userId`, `sourceType`, `sourceId`) are pinned with decoy rows in "an
    // attempt whose questions were all left unanswered" below instead of here: THIS
    // attempt earns a real award, so a decoy planted alongside it would compete with that
    // real row in the same unordered, un-LIMITed query once a filter is dropped — review
    // round 2 ran exactly that setup nine times and got 8 kills, 1 survivor. The unanswered
    // attempt earns nothing, so no real row is there to race.
    expect(second.body.pointsEarned).toBe(9);

    const ledger = await db
      .select({ id: point_events.id })
      .from(point_events)
      .where(
        and(
          eq(point_events.sourceId, fixture.attemptId),
          eq(point_events.userId, fixture.studentId),
        ),
      );
    expect(ledger).toHaveLength(1);

    // T7 acceptance 4 (row-count half): the replay must not re-run badge evaluation — one
    // `user_badges` row for this student, not two, despite `submit` having been called
    // twice.
    const badgeRows = await db
      .select({ id: user_badges.id })
      .from(user_badges)
      .where(eq(user_badges.userId, fixture.studentId));
    expect(badgeRows).toHaveLength(1);

    // The direct proof: `enqueueUserRebuild` fires once per fresh pass, never on a
    // replay, so two `submit` calls (row 5 then row 2) must leave the spy called exactly
    // once.
    expect(scoringRebuildQueue.enqueueUserRebuild).toHaveBeenCalledTimes(1);
  });

  it('T7 acceptance 1+4 (T13 extended): a passing attempt on a certificate-granting test awards a badge, issues a certificate, enqueues the rebuild only after badges AND the certificate land, and a replay adds no new rows', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient } = ready();

    // Exactly at the 50% pass bar, deliberately NOT 100%: a perfect score would also
    // satisfy the seeded `perfect-score` badge rule, which would make `newBadges` a
    // two-element array and complicate the assertions below with a fact this test does
    // not exist to prove. One right, one wrong, both worth 5, scores exactly 50.00.
    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-cert-badge',
      passScorePercent: '50.00',
      pointsReward: 7,
      questions: [
        {
          type: 'single_choice',
          pointsPossible: 5,
          options: [true, false],
          answer: { selectedOptionIndexes: [0] },
          sortOrder: 0,
        },
        {
          type: 'single_choice',
          pointsPossible: 5,
          options: [true, false],
          answer: { selectedOptionIndexes: [1] },
          sortOrder: 1,
        },
      ],
    });
    await grantCertificate(db, fixture.testId, 'submit-cert-badge');

    // Ordering (hard constraint, this task; extended by T13): badges AND certificate
    // issuance land BEFORE the scoring-rebuild enqueue. Asserted by looking at the
    // DATABASE from inside the enqueue call itself — the strongest form, because it does
    // not depend on which order independent spies happened to be invoked in, only on what
    // state had actually committed by the time the enqueue fired. The certificate half
    // pins T13: `user_stats.certificates_count` is rebuilt from the `certificates` table,
    // so a rebuild that fires before the certificate row commits undercounts it.
    const enqueuedFor: string[] = [];
    const scoringRebuildQueue: ScoringRebuildQueueService = {
      enqueueUserRebuild: vi.fn(async (userId: string) => {
        const badgeRowsAtEnqueueTime = await db
          .select({ id: user_badges.id })
          .from(user_badges)
          .where(eq(user_badges.userId, userId));
        expect(badgeRowsAtEnqueueTime.length).toBeGreaterThan(0);
        const certificateRowsAtEnqueueTime = await db
          .select({ id: certificates.id })
          .from(certificates)
          .where(eq(certificates.attemptId, fixture.attemptId));
        expect(certificateRowsAtEnqueueTime.length).toBeGreaterThan(0);
        enqueuedFor.push(userId);
      }),
      enqueueFullRebuild: vi.fn(),
      ensureScheduledFullRebuild: vi.fn(),
    } as unknown as ScoringRebuildQueueService;
    const svcWithSpy = buildService(dbClient, DEFAULT_GRACE_SECONDS, scoringRebuildQueue);

    const first = await svcWithSpy.submit(fixture.studentId, fixture.attemptId);
    if (first.outcome !== 'graded') {
      throw new Error('unreachable');
    }

    expect(first.body).toMatchObject({ scorePercent: 50, passed: true, pointsEarned: 7 });
    expect(first.body.newBadges).toEqual([{ slug: 'first-pass', name: "Birinchi g'alaba" }]);
    expect(first.body.certificateCode).toEqual(expect.stringMatching(/^[0-9A-Z]{12}$/));
    expect(enqueuedFor).toEqual([fixture.studentId]);

    // point_events: one attempt award (source_type='test_attempt') + one badge award
    // (source_type='badge') — the ledger is append-only, never a single row updated.
    const ledgerRows = await db
      .select({ sourceType: point_events.sourceType, points: point_events.points })
      .from(point_events)
      .where(eq(point_events.userId, fixture.studentId));
    expect(ledgerRows).toHaveLength(2);
    expect(ledgerRows).toEqual(
      expect.arrayContaining([
        { sourceType: 'test_attempt', points: 7 },
        { sourceType: 'badge', points: 10 }, // first-pass's seeded pointsReward
      ]),
    );

    const badgeRows = await db
      .select({ id: user_badges.id })
      .from(user_badges)
      .where(eq(user_badges.userId, fixture.studentId));
    expect(badgeRows).toHaveLength(1);

    const certificateRows = await db
      .select({ id: certificates.id, code: certificates.code, attemptId: certificates.attemptId })
      .from(certificates)
      .where(eq(certificates.attemptId, fixture.attemptId));
    expect(certificateRows).toHaveLength(1);
    expect(certificateRows[0]?.code).toBe(first.body.certificateCode);

    // REPLAY — acceptance 4: same result, `newBadges: []`, and NO new rows anywhere.
    const second = await svcWithSpy.submit(fixture.studentId, fixture.attemptId);
    if (second.outcome !== 'graded') {
      throw new Error('unreachable');
    }
    expect(second.body.scorePercent).toBe(50);
    expect(second.body.pointsEarned).toBe(7);
    expect(second.body.certificateCode).toBe(first.body.certificateCode);
    expect(second.body.newBadges).toEqual([]);
    // The enqueue must not fire again on a replay — badge evaluation is what it depends
    // on, and that must not re-run either.
    expect(enqueuedFor).toEqual([fixture.studentId]);

    const ledgerRowsAfterReplay = await db
      .select({ id: point_events.id })
      .from(point_events)
      .where(eq(point_events.userId, fixture.studentId));
    expect(ledgerRowsAfterReplay).toHaveLength(2);
    const badgeRowsAfterReplay = await db
      .select({ id: user_badges.id })
      .from(user_badges)
      .where(eq(user_badges.userId, fixture.studentId));
    expect(badgeRowsAfterReplay).toHaveLength(1);
    const certificateRowsAfterReplay = await db
      .select({ id: certificates.id })
      .from(certificates)
      .where(eq(certificates.attemptId, fixture.attemptId));
    expect(certificateRowsAfterReplay).toHaveLength(1);
  });

  it("P7-T9b: a passing attempt completes the passed test's item on every PUBLISHED path referencing it, never on a draft one, and a submit REPLAY does not re-run the writer at all", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-path-completions',
      passScorePercent: '50.00',
      questions: [
        {
          type: 'single_choice',
          pointsPossible: 1,
          options: [true, false],
          answer: { selectedOptionIndexes: [0] },
        },
      ],
    });

    // TWO published paths reference the SAME passed test — proves "ALL published paths",
    // not just the first match. A THIRD, draft path also references it — proves the
    // published-only filter (mutation pin: dropping that filter would complete this one
    // too).
    const publishedA = await seedTestPathItem(db, {
      teacherId: fixture.teacherId,
      testId: fixture.testId,
      suffix: 'a',
    });
    const publishedB = await seedTestPathItem(db, {
      teacherId: fixture.teacherId,
      testId: fixture.testId,
      suffix: 'b',
    });
    const draftPath = await seedTestPathItem(db, {
      teacherId: fixture.teacherId,
      testId: fixture.testId,
      suffix: 'draft',
      status: 'draft',
    });

    const first = await svc.submit(fixture.studentId, fixture.attemptId);
    if (first.outcome !== 'graded') {
      throw new Error('unreachable');
    }
    expect(first.body.passed).toBe(true);

    const completionRows = await db
      .select({ pathItemId: learning_path_completions.pathItemId })
      .from(learning_path_completions)
      .where(eq(learning_path_completions.userId, fixture.studentId));
    const completedItemIds = completionRows.map((row) => row.pathItemId).sort();
    expect(completedItemIds).toEqual([publishedA.itemId, publishedB.itemId].sort());
    expect(completedItemIds).not.toContain(draftPath.itemId);

    // REPLAY — `runAfterFreshPass` (and therefore the path-completions writer) only ever
    // runs on a FRESH grade (`AttemptsSubmitService`'s own header: a replay's
    // `isFreshGrade` is `false`, so only `certificateStep` re-runs). No error, same two
    // rows — the writer's own `ON CONFLICT DO NOTHING` idempotency is proved directly
    // against `PathsRepository` in `paths.integration.test.ts` (calling the SAME real
    // write twice, which this submit-level replay structurally cannot exercise).
    const second = await svc.submit(fixture.studentId, fixture.attemptId);
    if (second.outcome !== 'graded') {
      throw new Error('unreachable');
    }
    const completionRowsAfterReplay = await db
      .select({ pathItemId: learning_path_completions.pathItemId })
      .from(learning_path_completions)
      .where(eq(learning_path_completions.userId, fixture.studentId));
    expect(completionRowsAfterReplay).toHaveLength(2);
  });

  it('T7 acceptance 2: a FAILING attempt on a certificate-granting test earns no certificate, no badge, and enqueues nothing', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-cert-fail',
      passScorePercent: '90.00',
      pointsReward: 7,
      questions: [
        {
          type: 'single_choice',
          pointsPossible: 10,
          options: [true, false],
          // Wrong on purpose — fails a 90% pass bar.
          answer: { selectedOptionIndexes: [1] },
        },
      ],
    });
    await grantCertificate(db, fixture.testId, 'submit-cert-fail');
    // P7-T9b: a published path also references this test — mutation pin for "drop the
    // pass check" on the path-completions writer specifically (badges/certificates above
    // already pin the same gate for themselves, but neither exercises this writer).
    const publishedPath = await seedTestPathItem(db, {
      teacherId: fixture.teacherId,
      testId: fixture.testId,
      suffix: 'submit-cert-fail',
    });

    const scoringRebuildQueue: ScoringRebuildQueueService = {
      enqueueUserRebuild: vi.fn(),
      enqueueFullRebuild: vi.fn(),
      ensureScheduledFullRebuild: vi.fn(),
    } as unknown as ScoringRebuildQueueService;
    const svcWithSpy = buildService(dbClient, DEFAULT_GRACE_SECONDS, scoringRebuildQueue);

    const result = await svcWithSpy.submit(fixture.studentId, fixture.attemptId);
    if (result.outcome !== 'graded') {
      throw new Error('unreachable');
    }

    expect(result.body).toMatchObject({ passed: false, pointsEarned: 0 });
    expect(result.body.certificateCode).toBeUndefined();
    expect(result.body.newBadges).toEqual([]);
    expect(scoringRebuildQueue.enqueueUserRebuild).not.toHaveBeenCalled();

    const certificateRows = await db
      .select({ id: certificates.id })
      .from(certificates)
      .where(eq(certificates.attemptId, fixture.attemptId));
    expect(certificateRows).toHaveLength(0);
    const badgeRows = await db
      .select({ id: user_badges.id })
      .from(user_badges)
      .where(eq(user_badges.userId, fixture.studentId));
    expect(badgeRows).toHaveLength(0);
    const completionRows = await db
      .select({ id: learning_path_completions.pathItemId })
      .from(learning_path_completions)
      .where(eq(learning_path_completions.pathItemId, publishedPath.itemId));
    expect(completionRows).toHaveLength(0);
  });

  it('row 4: a submit past the deadline and grace reports deadline_passed, grades the attempt into expired, and — CRITICAL C-1 — still runs the full award chain as a side effect even though the 410 body carries none of it', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-late',
      passScorePercent: '50.00',
      pointsReward: 4,
      questions: MIXED_PAPER,
    });
    await grantCertificate(db, fixture.testId, 'submit-late');
    await setDeadline(db, fixture.attemptId, new Date(Date.now() - 60_000));

    const scoringRebuildQueue: ScoringRebuildQueueService = {
      enqueueUserRebuild: vi.fn(),
      enqueueFullRebuild: vi.fn(),
      ensureScheduledFullRebuild: vi.fn(),
    } as unknown as ScoringRebuildQueueService;
    const svcWithSpy = buildService(dbClient, DEFAULT_GRACE_SECONDS, scoringRebuildQueue);

    expect(await svcWithSpy.submit(fixture.studentId, fixture.attemptId)).toEqual({
      outcome: 'deadline_passed',
    });

    // Graded, not zeroed — an expired attempt still carries its score
    // (docs/04-DATA-MODEL.md § 7); the 410 withholds it from the BODY, that is all.
    const [row] = await db
      .select({
        status: test_attempts.status,
        scorePercent: test_attempts.scorePercent,
        submittedAt: test_attempts.submittedAt,
      })
      .from(test_attempts)
      .where(eq(test_attempts.id, fixture.attemptId));
    expect(row?.status).toBe('expired');
    expect(row?.scorePercent).toBe('75.00');
    // A late submit is still a submit (docs/04-DATA-MODEL.md § 7, owner ruling 2026-08-21).
    expect(row?.submittedAt).toBeInstanceOf(Date);

    // C-1: this is the ENTIRE point of the fix — a passing row 4 must award identically to
    // a passing row 5 or a passing sweep (`04-DATA-MODEL.md` § 7, "the sweep must never be
    // able to change the outcome"). No result body carries these, but the durable rows must
    // exist, mirroring `attempts-sweep.integration.test.ts`'s "T7 acceptance 5" assertions.
    expect(scoringRebuildQueue.enqueueUserRebuild).toHaveBeenCalledWith(fixture.studentId);

    const ledgerRows = await db
      .select({ sourceType: point_events.sourceType, points: point_events.points })
      .from(point_events)
      .where(eq(point_events.userId, fixture.studentId));
    expect(ledgerRows).toHaveLength(2);
    expect(ledgerRows).toEqual(
      expect.arrayContaining([
        { sourceType: 'test_attempt', points: 4 },
        { sourceType: 'badge', points: 10 }, // first-pass's seeded pointsReward
      ]),
    );

    const badgeRows = await db
      .select({ id: user_badges.id })
      .from(user_badges)
      .where(eq(user_badges.userId, fixture.studentId));
    expect(badgeRows).toHaveLength(1);

    const certificateRows = await db
      .select({ id: certificates.id })
      .from(certificates)
      .where(eq(certificates.attemptId, fixture.attemptId));
    expect(certificateRows).toHaveLength(1);
  });

  it('row 4 negative twin: a FAILING submit past the deadline and grace still reports deadline_passed, but awards nothing', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-late-fail',
      passScorePercent: '90.00',
      pointsReward: 4,
      questions: MIXED_PAPER, // scores 75.00 — fails a 90% bar
    });
    await grantCertificate(db, fixture.testId, 'submit-late-fail');
    await setDeadline(db, fixture.attemptId, new Date(Date.now() - 60_000));

    const scoringRebuildQueue: ScoringRebuildQueueService = {
      enqueueUserRebuild: vi.fn(),
      enqueueFullRebuild: vi.fn(),
      ensureScheduledFullRebuild: vi.fn(),
    } as unknown as ScoringRebuildQueueService;
    const svcWithSpy = buildService(dbClient, DEFAULT_GRACE_SECONDS, scoringRebuildQueue);

    expect(await svcWithSpy.submit(fixture.studentId, fixture.attemptId)).toEqual({
      outcome: 'deadline_passed',
    });

    const [row] = await db
      .select({ status: test_attempts.status, scorePercent: test_attempts.scorePercent })
      .from(test_attempts)
      .where(eq(test_attempts.id, fixture.attemptId));
    expect(row?.status).toBe('expired');
    expect(row?.scorePercent).toBe('75.00');

    expect(scoringRebuildQueue.enqueueUserRebuild).not.toHaveBeenCalled();

    const ledgerRows = await db
      .select({ id: point_events.id })
      .from(point_events)
      .where(eq(point_events.userId, fixture.studentId));
    expect(ledgerRows).toHaveLength(0);

    const badgeRows = await db
      .select({ id: user_badges.id })
      .from(user_badges)
      .where(eq(user_badges.userId, fixture.studentId));
    expect(badgeRows).toHaveLength(0);

    const certificateRows = await db
      .select({ id: certificates.id })
      .from(certificates)
      .where(eq(certificates.attemptId, fixture.attemptId));
    expect(certificateRows).toHaveLength(0);
  });

  it('row 3: an already-expired attempt reports deadline_passed and is never re-graded', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-already-expired',
      passScorePercent: '50.00',
      pointsReward: 4,
      status: 'expired',
      questions: MIXED_PAPER,
    });

    expect(await svc.submit(fixture.studentId, fixture.attemptId)).toEqual({
      outcome: 'deadline_passed',
    });

    // The seeded 0.00 survives — re-grading would have overwritten it with 75.00, which
    // `score_percent` immutability forbids outright.
    const [row] = await db
      .select({ scorePercent: test_attempts.scorePercent })
      .from(test_attempts)
      .where(eq(test_attempts.id, fixture.attemptId));
    expect(row?.scorePercent).toBe('0.00');
  });

  it("row 1: another student's attempt is NOT_FOUND, never a 403 and never a score", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-wrong-owner',
      passScorePercent: '50.00',
      pointsReward: 4,
      questions: MIXED_PAPER,
    });

    await expect(svc.submit('someone-else', fixture.attemptId)).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
  });

  it("reveal_answers 'never': the student's own result is returned, the answer key is not", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-reveal-never',
      passScorePercent: '50.00',
      pointsReward: 4,
      questions: MIXED_PAPER,
    });
    await setReveal(db, fixture.testId, 'never');
    await seedQuestionExplanation(dbClient, {
      attemptQuestionId: fixture.questions[0]!.attemptQuestionId,
      locale: 'uz',
      explanation: 'leaked?',
    });

    const result = await svc.submit(fixture.studentId, fixture.attemptId);
    if (result.outcome !== 'graded') {
      throw new Error('unreachable');
    }

    for (const item of result.body.review) {
      expect(item.correctAnswer).toBeUndefined();
      expect(item.explanation).toBeUndefined();
    }
    // The gate covers correctAnswer/explanation ONLY — these are the student's own result
    // and are returned under all three settings, `never` included (docs/05-API.md).
    expect(result.body.review[0]).toMatchObject({ isCorrect: true, pointsAwarded: 10 });
    expect(result.body.scorePercent).toBe(75);
  });

  it("reveal_answers 'after_test_closes' with available_to NULL never reveals — a test that never closes never reveals", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-reveal-null-close',
      passScorePercent: '50.00',
      pointsReward: 4,
      questions: MIXED_PAPER,
    });
    await setReveal(db, fixture.testId, 'after_test_closes', null);

    const result = await svc.submit(fixture.studentId, fixture.attemptId);
    if (result.outcome !== 'graded') {
      throw new Error('unreachable');
    }
    // `now > null` is TRUE in JavaScript, so a missing null guard reveals every such test
    // immediately — the exact silent early leak docs/05-API.md rules against.
    for (const item of result.body.review) {
      expect(item.correctAnswer).toBeUndefined();
    }
  });

  it("reveal_answers 'after_test_closes' reveals once available_to has passed, and not before", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const open = await seedGradingFixture(dbClient, {
      suffix: 'submit-reveal-open',
      passScorePercent: '50.00',
      pointsReward: 4,
      questions: MIXED_PAPER,
    });
    await setReveal(db, open.testId, 'after_test_closes', new Date(Date.now() + 60 * 60 * 1000));

    const closed = await seedGradingFixture(dbClient, {
      suffix: 'submit-reveal-closed',
      passScorePercent: '50.00',
      pointsReward: 4,
      questions: MIXED_PAPER,
    });
    await setReveal(db, closed.testId, 'after_test_closes', new Date(Date.now() - 60 * 60 * 1000));

    const openResult = await svc.submit(open.studentId, open.attemptId);
    const closedResult = await svc.submit(closed.studentId, closed.attemptId);
    if (openResult.outcome !== 'graded' || closedResult.outcome !== 'graded') {
      throw new Error('unreachable');
    }

    expect(openResult.body.review[0]?.correctAnswer).toBeUndefined();
    expect(closedResult.body.review[0]?.correctAnswer).toEqual([closed.questions[0]!.optionIds[0]]);
  });

  it('an explanation in a locale the attempt was not taken in is not shown', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-explanation-locale',
      passScorePercent: '50.00',
      pointsReward: 4,
      questions: MIXED_PAPER,
    });
    await setReveal(db, fixture.testId, 'after_submit');
    // The attempt's frozen locale is 'uz'; this explanation is Russian.
    await seedQuestionExplanation(dbClient, {
      attemptQuestionId: fixture.questions[0]!.attemptQuestionId,
      locale: 'ru',
      explanation: 'ru-only explanation',
    });

    const result = await svc.submit(fixture.studentId, fixture.attemptId);
    if (result.outcome !== 'graded') {
      throw new Error('unreachable');
    }
    expect(result.body.review[0]?.explanation).toBeUndefined();
    // The gate is open, so the correct answer IS there — this test isolates locale, not
    // the gate.
    expect(result.body.review[0]?.correctAnswer).toBeDefined();
  });

  it('review is ordered by the frozen paper sort order, not by insertion or by id', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    // Seeded in reverse sort order on purpose: a `findReviewPaper` that lost its ORDER BY
    // would come back in physical order, which is insertion order here.
    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-order',
      passScorePercent: '50.00',
      pointsReward: 4,
      questions: [
        { type: 'single_choice', pointsPossible: 5, options: [true, false], sortOrder: 2 },
        { type: 'single_choice', pointsPossible: 5, options: [true, false], sortOrder: 1 },
        { type: 'single_choice', pointsPossible: 5, options: [true, false], sortOrder: 0 },
      ],
    });
    await setReveal(db, fixture.testId, 'never');

    const result = await svc.submit(fixture.studentId, fixture.attemptId);
    if (result.outcome !== 'graded') {
      throw new Error('unreachable');
    }
    expect(result.body.review.map((item) => item.attemptQuestionId)).toEqual([
      fixture.questions[2]!.attemptQuestionId,
      fixture.questions[1]!.attemptQuestionId,
      fixture.questions[0]!.attemptQuestionId,
    ]);
  });

  it('an attempt whose questions were all left unanswered scores 0 and still lists every question', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-none-answered',
      passScorePercent: '50.00',
      pointsReward: 4,
      questions: [
        { type: 'single_choice', pointsPossible: 5, options: [true, false], sortOrder: 0 },
        { type: 'single_choice', pointsPossible: 5, options: [true, false], sortOrder: 1 },
      ],
    });
    await setReveal(db, fixture.testId, 'never');

    // Decoys for `findAwardedPoints`'s three filters (review round 2, MAJOR 1 and MAJOR 2).
    // This attempt fails and earns NOTHING, so — unlike "row 2: a replay" above — there is
    // no real award row for a decoy to race: under each single-filter mutation below,
    // exactly one of these three matches and the query has nothing else it could
    // unpredictably return instead, which is what makes the pin deterministic rather than
    // dependent on Postgres's unspecified row order.
    const decoyOtherAttemptId = randomUUID();
    const decoyUser = await insertUser(
      dbClient,
      'attempts-submit-none-answered-decoy-user',
      'attempts-submit-none-answered-decoy-user@example.com',
    );
    await db.insert(point_events).values([
      // Same student, a DIFFERENT source — pins the `sourceId` filter.
      {
        userId: fixture.studentId,
        sourceType: 'test_attempt',
        sourceId: decoyOtherAttemptId,
        points: 111,
      },
      // A DIFFERENT student, the SAME source (this attempt) — pins the `userId` filter.
      { userId: decoyUser, sourceType: 'test_attempt', sourceId: fixture.attemptId, points: 222 },
      // Same student, the SAME source, a DIFFERENT source type — pins the `sourceType`
      // filter against the other point-award kinds Phase 6 will start writing.
      { userId: fixture.studentId, sourceType: 'badge', sourceId: fixture.attemptId, points: 333 },
    ]);

    const result = await svc.submit(fixture.studentId, fixture.attemptId);
    if (result.outcome !== 'graded') {
      throw new Error('unreachable');
    }
    expect(result.body).toMatchObject({ scorePercent: 0, pointsAwarded: 0, passed: false });
    expect(result.body.review).toHaveLength(2);
    // A fail awards nothing (docs/04-DATA-MODEL.md § 7) — none of the three decoys above,
    // including the one sharing this attempt's own id, is a `test_attempt` award for this
    // student.
    expect(result.body.pointsEarned).toBe(0);

    const ledger = await db.execute<{ count: string }>(
      sql`SELECT count(*)::text AS count FROM point_events
          WHERE user_id = ${fixture.studentId}
            AND source_type = 'test_attempt'
            AND source_id = ${fixture.attemptId}::uuid`,
    );
    expect(ledger.rows[0]?.count).toBe('0');
  });
});
