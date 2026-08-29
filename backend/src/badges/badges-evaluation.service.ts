import { Inject, Injectable, Logger } from '@nestjs/common';

import type { AttemptNewBadge, LocaleCode } from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { badgeRuleSchema, type BadgeRule } from './badges-rule.schema';
import { resolveBadgeTranslation } from './badges-locale';
import { BadgesRepository, type BadgeRow, type BadgeTranslationRow } from './badges.repository';

/**
 * `evaluateBadgesForUser` — the automatic side of `docs/04-DATA-MODEL.md` § 8's badge
 * rules. Called by the grading path once an attempt's `point_events`/`test_attempts`
 * writes have committed (a later task wires that call in; this service only exposes the
 * method, per this task's design constraints). Never called inline with an attempt still
 * `in_progress`.
 *
 * Reads SOURCE tables only (`point_events`, `test_attempts`) through
 * `BadgesRepository` — never the `user_stats` cache, which may lag behind them
 * (AGENTS.md hard rule 7).
 */
@Injectable()
export class BadgesEvaluationService {
  private readonly logger = new Logger(BadgesEvaluationService.name);

  constructor(
    @Inject(DRIZZLE) private readonly dbClient: DbClient,
    private readonly repository: BadgesRepository,
  ) {}

  /** `rule` is `unknown` at the type level (plain `jsonb`, no DB constraint) — this is
   * the ONE place it is trusted, and only after `badgeRuleSchema` has validated it. */
  private evaluateCondition(
    rule: BadgeRule,
    userId: string,
    metrics: {
      passedTestsCount: () => Promise<number>;
      totalPoints: () => Promise<number>;
      perfectScore: () => Promise<boolean>;
      passedTestsInCategory: (categoryId: string) => Promise<number>;
    },
  ): Promise<boolean> {
    switch (rule.type) {
      case 'tests_passed':
        return metrics.passedTestsCount().then((count) => count >= rule.count);
      case 'total_points':
        return metrics.totalPoints().then((points) => points >= rule.points);
      case 'perfect_score':
        return metrics.perfectScore();
      case 'tests_passed_in_category':
        return metrics.passedTestsInCategory(rule.categoryId).then((count) => count >= rule.count);
      default:
        rule satisfies never;
        throw new Error(`evaluateCondition: unhandled rule type ${JSON.stringify(rule)}`);
    }
  }

  /** Builds one pass's metric readers, each memoised for the DURATION OF THIS PASS only
   * — several badges can share the same rule type (`first-pass`, `five-passed`,
   * `twenty-five-passed` all read `countDistinctPassedTests`), so within one pass each
   * metric is computed once, not once per badge. It is NOT memoised across passes: a
   * fresh instance is built for every fixpoint pass in `evaluateBadgesForUser` below,
   * because a prior pass's `awardBadgePoints` write just changed the source tables this
   * metric reads. */
  private createMetrics(userId: string): {
    passedTestsCount: () => Promise<number>;
    totalPoints: () => Promise<number>;
    perfectScore: () => Promise<boolean>;
    passedTestsInCategory: (categoryId: string) => Promise<number>;
  } {
    let passedTestsCountPromise: Promise<number> | undefined;
    let totalPointsPromise: Promise<number> | undefined;
    let perfectScorePromise: Promise<boolean> | undefined;
    const passedTestsInCategoryPromises = new Map<string, Promise<number>>();

    return {
      passedTestsCount: (): Promise<number> => {
        passedTestsCountPromise ??= this.repository.countDistinctPassedTests(userId);
        return passedTestsCountPromise;
      },
      totalPoints: (): Promise<number> => {
        totalPointsPromise ??= this.repository.sumTotalPoints(userId);
        return totalPointsPromise;
      },
      perfectScore: (): Promise<boolean> => {
        perfectScorePromise ??= this.repository.hasPerfectScoreAttempt(userId);
        return perfectScorePromise;
      },
      passedTestsInCategory: (categoryId: string): Promise<number> => {
        let promise = passedTestsInCategoryPromises.get(categoryId);
        if (promise === undefined) {
          promise = this.repository.countDistinctPassedTestsInCategory(userId, categoryId);
          passedTestsInCategoryPromises.set(categoryId, promise);
        }
        return promise;
      },
    };
  }

  async evaluateBadgesForUser(userId: string, locale: LocaleCode): Promise<AttemptNewBadge[]> {
    const allCandidates = await this.repository.listActiveAutomaticBadges();
    const heldBadgeIds = await this.repository.listHeldBadgeIds(userId);
    // Skip already-held candidates before opening any transaction — a perf floor for the
    // grading path, which calls this after every graded attempt.
    let remaining = allCandidates.filter((badge) => !heldBadgeIds.has(badge.id));

    const newlyAwarded: BadgeRow[] = [];

    // FIXPOINT (owner ruling, 2026-08-29): rule types chain — awarding one badge's
    // points can push `total_points` over a DIFFERENT badge's threshold in the SAME
    // call (e.g. a student at 85 points passes their 5th distinct test: `five-passed`
    // awards +25, taking them to 110, which should also award `hundred-points` in this
    // same call). `listActiveAutomaticBadges` returns candidates in a deterministic
    // `ORDER BY slug`, so this loop's outcome does not depend on candidate order.
    // Each pass builds FRESH metrics (`createMetrics` above) and evaluates only the
    // candidates still unresolved from the previous pass. A pass that awards nothing
    // stops the loop; a pass that awards something removes those badges from
    // `remaining` before the next pass. That bounds the loop to at most
    // `remaining.length` passes — each continuing pass strictly shrinks `remaining`.
    for (;;) {
      const metrics = this.createMetrics(userId);
      const stillRemaining: BadgeRow[] = [];
      let awardedThisPass = false;

      for (const badge of remaining) {
        if (badge.rule === null) {
          this.logger.warn(
            `evaluateBadgesForUser: badge ${badge.slug} (${badge.id}) is automatic with rule=NULL — skipping`,
          );
          continue;
        }

        const parsedRule = badgeRuleSchema.safeParse(badge.rule);
        if (!parsedRule.success) {
          this.logger.warn(
            `evaluateBadgesForUser: badge ${badge.slug} (${badge.id}) has an unrecognised rule — skipping: ${JSON.stringify(badge.rule)}`,
          );
          continue;
        }

        const conditionMet = await this.evaluateCondition(parsedRule.data, userId, metrics);
        if (!conditionMet) {
          stillRemaining.push(badge);
          continue;
        }

        const inserted = await this.dbClient.db.transaction(async (tx) => {
          const award = await this.repository.awardBadge(tx, {
            userId,
            badgeId: badge.id,
            awardedBy: null,
            reason: null,
          });
          // Points are awarded ONLY when the insert actually inserted — a re-evaluation
          // of an already-held badge must never re-award points (this task's design
          // constraint; pinned by mutation-tested integration coverage).
          if (award.inserted && badge.pointsReward > 0) {
            const pointsAward = await this.repository.awardBadgePoints(tx, {
              userId,
              badgeId: badge.id,
              points: badge.pointsReward,
            });
            // `user_badges` was just inserted fresh, so `idempotent_award` should never
            // already hold a (userId, 'badge', badgeId) row — this should be impossible.
            // Log it rather than silently dropping the points, so a genuine divergence
            // is visible instead of a student quietly missing a badge's points.
            if (!pointsAward.inserted) {
              this.logger.warn(
                `evaluateBadgesForUser: awardBadgePoints no-op for a freshly-inserted badge — user ${userId}, badge ${badge.slug} (${badge.id})`,
              );
            }
          }
          return award.inserted;
        });

        if (inserted) {
          newlyAwarded.push(badge);
          awardedThisPass = true;
        }
        // `inserted === false` here means the badge was already held by a CONCURRENT
        // award that won the race between the `heldBadgeIds` pre-filter and this
        // transaction — no source-table state changed, so it is dropped rather than
        // pushed back onto `stillRemaining`.
      }

      if (!awardedThisPass) {
        break;
      }
      remaining = stillRemaining;
    }

    if (newlyAwarded.length === 0) {
      return [];
    }

    const translations = await this.repository.listTranslationsForBadgeIds(
      newlyAwarded.map((badge) => badge.id),
    );
    const translationsByBadgeId = new Map<string, BadgeTranslationRow[]>();
    for (const tr of translations) {
      const list = translationsByBadgeId.get(tr.badgeId) ?? [];
      list.push(tr);
      translationsByBadgeId.set(tr.badgeId, list);
    }

    const result: AttemptNewBadge[] = [];
    for (const badge of newlyAwarded) {
      const resolved = resolveBadgeTranslation(translationsByBadgeId.get(badge.id) ?? [], locale);
      if (resolved === undefined) {
        this.logger.warn(
          `evaluateBadgesForUser: badge ${badge.slug} (${badge.id}) was awarded but has no translations — omitting from newBadges`,
        );
        continue;
      }
      result.push({ slug: badge.slug, name: resolved.translation.name });
    }
    return result;
  }
}
