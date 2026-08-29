import path from 'node:path';

import { and, eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { auth_user } from '../db/schema/auth.schema';
import { tests } from '../db/schema/assessment.schema';
import { test_attempts } from '../db/schema/attempts.schema';
import { badges, badge_translations, user_badges } from '../db/schema/badges.schema';
import { point_events } from '../db/schema/scoring.schema';
import { categories } from '../db/schema/taxonomy.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { BadgesEvaluationService } from './badges-evaluation.service';
import { BadgesRepository } from './badges.repository';

const MIGRATIONS_FOLDER = path.join(__dirname, '../../drizzle');

/**
 * `BadgesEvaluationService.evaluateBadgesForUser` against a real Postgres — T5's
 * correctness-critical surface (badge awards write the points ledger). Fixtures write
 * `test_attempts`/`point_events` directly, the same way `test-analytics.integration.test.ts`
 * bypasses the real attempt pipeline: the evaluator only ever reads `test_attempts.passed`
 * /`.scorePercent`/`.testId` and `point_events.points`, none of which the answer-secrecy
 * tables gate, so nothing here needs `attempt_questions`/`attempt_answers` seeded at all.
 *
 * No `seedDatabase()` here on purpose — the MVP badge catalogue (`db/seed-badges.ts`) is
 * covered by its own idempotency test, and running it here would make every "exactly N
 * badges evaluate" assertion depend on that catalogue's exact contents. Each test inserts
 * only the `badges` rows its own rule needs.
 */
describe('BadgesEvaluationService.evaluateBadgesForUser (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let repository: BadgesRepository;
  let service: BadgesEvaluationService;
  let categoryId: string;
  let otherCategoryId: string;
  let userCounter = 0;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    client = createDbClient(infra.env.DATABASE_URL);
    await migrate(client.db, { migrationsFolder: MIGRATIONS_FOLDER });

    repository = new BadgesRepository(client);
    service = new BadgesEvaluationService(client, repository);

    const [category] = await client.db
      .insert(categories)
      .values({ slug: 'badges-eval-category' })
      .returning({ id: categories.id });
    const [otherCategory] = await client.db
      .insert(categories)
      .values({ slug: 'badges-eval-other-category' })
      .returning({ id: categories.id });
    if (!category || !otherCategory) {
      throw new Error('category insert returned no row');
    }
    categoryId = category.id;
    otherCategoryId = otherCategory.id;
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  async function insertUser(): Promise<string> {
    userCounter += 1;
    const id = `badges-eval-user-${userCounter}`;
    const [row] = await client!.db
      .insert(auth_user)
      .values({ id, name: id, email: `${id}@example.com` })
      .returning({ id: auth_user.id });
    if (!row) {
      throw new Error(`failed to insert user ${id}`);
    }
    return row.id;
  }

  async function insertTestRow(inCategoryId: string): Promise<string> {
    const authorId = await insertUser();
    const [row] = await client!.db
      .insert(tests)
      .values({
        authorId,
        categoryId: inCategoryId,
        originalLocale: 'uz',
        questionCount: 1,
      })
      .returning({ id: tests.id });
    if (!row) {
      throw new Error('tests insert returned no row');
    }
    return row.id;
  }

  async function insertAttempt(params: {
    userId: string;
    testId: string;
    attemptNo: number;
    scorePercent: string;
    passed: boolean;
  }): Promise<void> {
    await client!.db.insert(test_attempts).values({
      testId: params.testId,
      userId: params.userId,
      attemptNo: params.attemptNo,
      status: 'submitted',
      locale: 'uz',
      pointsPossible: 1,
      scorePercent: params.scorePercent,
      passed: params.passed,
    });
  }

  /** A distinct passed attempt on a FRESH test — the common case in these tests. */
  async function insertPassedTest(userId: string, inCategoryId: string): Promise<string> {
    const testId = await insertTestRow(inCategoryId);
    await insertAttempt({ userId, testId, attemptNo: 1, scorePercent: '100.00', passed: true });
    return testId;
  }

  async function insertBadge(spec: {
    slug: string;
    rule: Record<string, unknown> | null;
    pointsReward?: number;
  }): Promise<string> {
    const [row] = await client!.db
      .insert(badges)
      .values({
        slug: spec.slug,
        kind: 'automatic',
        rule: spec.rule,
        pointsReward: spec.pointsReward ?? 0,
        isActive: true,
      })
      .returning({ id: badges.id });
    if (!row) {
      throw new Error(`failed to insert badge ${spec.slug}`);
    }
    // Every test badge gets an 'en' translation — the evaluator omits a newly-awarded
    // badge from its return value when it has none (real seeded badges always have all
    // three locales; this is a fixture concern, not the evaluator's).
    await client!.db
      .insert(badge_translations)
      .values({ badgeId: row.id, locale: 'en', name: spec.slug, description: spec.slug });
    return row.id;
  }

  async function insertPointEvent(userId: string, points: number): Promise<void> {
    await client!.db.insert(point_events).values({
      userId,
      sourceType: 'manual_grant',
      sourceId: crypto.randomUUID(),
      points,
    });
  }

  it('tests_passed: awards AT the exact threshold, not below — and a retake of an already-passed test does not advance the count', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const userId = await insertUser();
    const slug = `tests-passed-threshold-${userId}`;
    await insertBadge({ slug, rule: { type: 'tests_passed', count: 5 } });

    // 4 distinct passed tests.
    for (let i = 0; i < 4; i += 1) {
      await insertPassedTest(userId, categoryId);
    }
    // A retake of the FIRST test — same test_id, a second passing attempt. Must not
    // advance the distinct count to 5.
    const firstTestId = (await client.db.select({ id: tests.id }).from(tests).limit(1))[0]?.id;
    if (firstTestId !== undefined) {
      await insertAttempt({
        userId,
        testId: firstTestId,
        attemptNo: 2,
        scorePercent: '100.00',
        passed: true,
      });
    }

    const belowThreshold = await service.evaluateBadgesForUser(userId, 'en');
    expect(belowThreshold.some((b) => b.slug === slug)).toBe(false);

    // A genuine 5th distinct passed test.
    await insertPassedTest(userId, categoryId);

    const atThreshold = await service.evaluateBadgesForUser(userId, 'en');
    expect(atThreshold.some((b) => b.slug === slug)).toBe(true);
  });

  /**
   * The `graded_has_score` CHECK (`docs/04-DATA-MODEL.md` § 7) is a ONE-WAY implication:
   * a graded status (`submitted`/`expired`) forces `score_percent`/`passed` non-null, but
   * it does NOT forbid a non-null `passed` on an ungraded row. A real grading write path
   * never produces this state, but the fixture CAN: this proves `countDistinctPassedTests`
   * defends against it with its own `status IN ('submitted', 'expired')` filter, rather
   * than trusting `passed = true` alone (reviewer MAJOR-2, matching
   * `ScoringRebuildRepository`'s identical filter).
   */
  it('countDistinctPassedTests ignores passed=true on a non-graded (abandoned) attempt, set out-of-band', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const userId = await insertUser();
    const slug = `abandoned-passed-${userId}`;
    await insertBadge({ slug, rule: { type: 'tests_passed', count: 1 } });

    const testId = await insertTestRow(categoryId);
    await client.db.insert(test_attempts).values({
      testId,
      userId,
      attemptNo: 1,
      status: 'abandoned',
      locale: 'uz',
      pointsPossible: 1,
      scorePercent: '100.00',
      passed: true,
    });

    const result = await service.evaluateBadgesForUser(userId, 'en');
    expect(
      result.some((b) => b.slug === slug),
      'not awarded from an ungraded row',
    ).toBe(false);
  });

  it('total_points: awards AT the exact threshold, not below', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const userId = await insertUser();
    const slug = `total-points-threshold-${userId}`;
    await insertBadge({ slug, rule: { type: 'total_points', points: 100 } });

    await insertPointEvent(userId, 90);
    const below = await service.evaluateBadgesForUser(userId, 'en');
    expect(below.some((b) => b.slug === slug)).toBe(false);

    await insertPointEvent(userId, 10); // now exactly 100
    const at = await service.evaluateBadgesForUser(userId, 'en');
    expect(at.some((b) => b.slug === slug)).toBe(true);
  });

  it('perfect_score: awards for score_percent = 100, not 99.99', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const userId = await insertUser();
    const slug = `perfect-score-${userId}`;
    await insertBadge({ slug, rule: { type: 'perfect_score' } });

    const nearMissTestId = await insertTestRow(categoryId);
    await insertAttempt({
      userId,
      testId: nearMissTestId,
      attemptNo: 1,
      scorePercent: '99.99',
      passed: true,
    });
    const notYet = await service.evaluateBadgesForUser(userId, 'en');
    expect(notYet.some((b) => b.slug === slug)).toBe(false);

    const perfectTestId = await insertTestRow(categoryId);
    await insertAttempt({
      userId,
      testId: perfectTestId,
      attemptNo: 1,
      scorePercent: '100.00',
      passed: true,
    });
    const now = await service.evaluateBadgesForUser(userId, 'en');
    expect(now.some((b) => b.slug === slug)).toBe(true);
  });

  it("tests_passed_in_category: only counts passed tests in the rule's own category", async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const userId = await insertUser();
    const slug = `category-threshold-${userId}`;
    await insertBadge({
      slug,
      rule: { type: 'tests_passed_in_category', categoryId, count: 2 },
    });

    // A passed test in the OTHER category — must not count.
    await insertPassedTest(userId, otherCategoryId);
    // One passed test in the RIGHT category — one short of the threshold.
    await insertPassedTest(userId, categoryId);

    const notYet = await service.evaluateBadgesForUser(userId, 'en');
    expect(notYet.some((b) => b.slug === slug)).toBe(false);

    await insertPassedTest(userId, categoryId);
    const now = await service.evaluateBadgesForUser(userId, 'en');
    expect(now.some((b) => b.slug === slug)).toBe(true);
  });

  it('skips a rule=NULL automatic badge and an unrecognised rule type, without crashing the rest of the evaluation', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const userId = await insertUser();
    const nullRuleSlug = `null-rule-${userId}`;
    const unknownRuleSlug = `unknown-rule-${userId}`;
    await insertBadge({ slug: nullRuleSlug, rule: null });
    await insertBadge({ slug: unknownRuleSlug, rule: { type: 'not_a_real_rule' } });
    const goodSlug = `good-rule-${userId}`;
    await insertBadge({ slug: goodSlug, rule: { type: 'perfect_score' } });

    const testId = await insertTestRow(categoryId);
    await insertAttempt({ userId, testId, attemptNo: 1, scorePercent: '100.00', passed: true });

    // A FRESH user against the same badge table can also legitimately qualify for
    // earlier tests' still-active badges (badges are global, not scoped to a test) — the
    // NULL-rule and unknown-rule-type badges above are the two this test actually pins;
    // it does not assert an exhaustive award list.
    const result = await service.evaluateBadgesForUser(userId, 'en');
    expect(result.some((b) => b.slug === nullRuleSlug)).toBe(false);
    expect(result.some((b) => b.slug === unknownRuleSlug)).toBe(false);
    expect(result.some((b) => b.slug === goodSlug)).toBe(true);
  });

  /**
   * The exactly-once pin (this task's acceptance check 6). `badges.repository.ts`'s
   * `awardBadge` MUST insert `user_badges` with `ON CONFLICT (user_id, badge_id) DO
   * NOTHING` — this test proves it by re-evaluating an already-awarded badge and checking
   * BOTH that the call does not throw AND that neither `user_badges` nor `point_events`
   * gained a second row. Mutation proof (report): temporarily removing
   * `.onConflictDoNothing(...)` from `awardBadge` makes the SECOND
   * `evaluateBadgesForUser` call below reject with a Postgres `23505` unique-violation
   * instead of resolving — the `does not throw on re-evaluation` assertion is the one
   * that catches it; row counts alone would not, because a rejected promise never reaches
   * them.
   */
  it('re-evaluating an already-awarded badge does not throw, and does not duplicate the user_badges row or the point_events row', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const userId = await insertUser();
    const slug = `exactly-once-${userId}`;
    const badgeId = await insertBadge({
      slug,
      rule: { type: 'perfect_score' },
      pointsReward: 42,
    });

    const testId = await insertTestRow(categoryId);
    await insertAttempt({ userId, testId, attemptNo: 1, scorePercent: '100.00', passed: true });

    const first = await service.evaluateBadgesForUser(userId, 'en');
    expect(first.some((b) => b.slug === slug)).toBe(true);

    await expect(
      service.evaluateBadgesForUser(userId, 'en'),
      'does not throw on re-evaluation',
    ).resolves.toEqual([]); // nothing NEWLY awarded the second time

    const userBadgeRows = await client.db
      .select()
      .from(user_badges)
      .where(and(eq(user_badges.userId, userId), eq(user_badges.badgeId, badgeId)));
    expect(userBadgeRows, 'exactly one user_badges row').toHaveLength(1);

    const pointEventRows = await client.db
      .select()
      .from(point_events)
      .where(
        and(
          eq(point_events.userId, userId),
          eq(point_events.sourceType, 'badge'),
          eq(point_events.sourceId, badgeId),
        ),
      );
    expect(pointEventRows, 'exactly one point_events row').toHaveLength(1);
    expect(pointEventRows[0]?.points).toBe(42);
  });

  /**
   * The FIXPOINT pin (Opus reviewer finding, owner ruling 2026-08-29) — the reviewer's
   * exact scenario. A student at 85 points passes their 5th distinct test: the
   * `tests_passed` badge's own `points_reward` (+25 -> 110) crosses the `total_points`
   * badge's threshold in the SAME `evaluateBadgesForUser` call. Slugs are prefixed
   * `aaa-`/`zzz-` on purpose — `listActiveAutomaticBadges` orders candidates `ORDER BY
   * slug`, so the DEPENDENT `total_points` badge is evaluated BEFORE the `tests_passed`
   * badge that triggers it. That is the worst case for a single-pass evaluator, proving
   * the fixpoint re-pass — not incidental in-pass ordering — is what makes this work.
   *
   * Mutation proof (report): collapsing the `for (;;)` fixpoint loop in
   * `evaluateBadgesForUser` back to a single pass makes the two named assertions below
   * fail — the `total_points` badge is read with the STALE (85-point) snapshot taken
   * before `tests_passed` was awarded, so it never crosses 100 and is never awarded.
   */
  it('fixpoint: a badge chained on a DIFFERENT badge award lands in the SAME evaluation call, regardless of candidate order', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const userId = await insertUser();
    const totalPointsSlug = `aaa-fixpoint-total-points-${userId}`;
    const testsPassedSlug = `zzz-fixpoint-tests-passed-${userId}`;
    const totalPointsBadgeId = await insertBadge({
      slug: totalPointsSlug,
      rule: { type: 'total_points', points: 100 },
      pointsReward: 15,
    });
    const testsPassedBadgeId = await insertBadge({
      slug: testsPassedSlug,
      rule: { type: 'tests_passed', count: 5 },
      pointsReward: 25,
    });

    await insertPointEvent(userId, 85); // one short of the 100 threshold
    for (let i = 0; i < 5; i += 1) {
      await insertPassedTest(userId, categoryId);
    }

    const result = await service.evaluateBadgesForUser(userId, 'en');

    expect(
      result.some((b) => b.slug === testsPassedSlug),
      'the badge that crosses the threshold is awarded',
    ).toBe(true);
    expect(
      result.some((b) => b.slug === totalPointsSlug),
      'the CHAINED badge is awarded in the SAME call, not left for a later call',
    ).toBe(true);

    const testsPassedPointsRows = await client.db
      .select()
      .from(point_events)
      .where(
        and(
          eq(point_events.userId, userId),
          eq(point_events.sourceType, 'badge'),
          eq(point_events.sourceId, testsPassedBadgeId),
        ),
      );
    expect(testsPassedPointsRows).toHaveLength(1);
    expect(testsPassedPointsRows[0]?.points).toBe(25);

    const totalPointsPointsRows = await client.db
      .select()
      .from(point_events)
      .where(
        and(
          eq(point_events.userId, userId),
          eq(point_events.sourceType, 'badge'),
          eq(point_events.sourceId, totalPointsBadgeId),
        ),
      );
    expect(totalPointsPointsRows).toHaveLength(1);
    expect(totalPointsPointsRows[0]?.points).toBe(15);
  });
});
