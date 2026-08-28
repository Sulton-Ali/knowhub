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
        return metrics
          .passedTestsInCategory(rule.categoryId)
          .then((count) => count >= rule.count);
      default:
        rule satisfies never;
        throw new Error(`evaluateCondition: unhandled rule type ${JSON.stringify(rule)}`);
    }
  }

  async evaluateBadgesForUser(userId: string, locale: LocaleCode): Promise<AttemptNewBadge[]> {
    const candidates = await this.repository.listActiveAutomaticBadges();

    // Memoised per call — several badges can share the same rule type (`first-pass`,
    // `five-passed`, `twenty-five-passed` all read `countDistinctPassedTests`), and each
    // metric only needs computing once against the SAME snapshot of the source tables.
    let passedTestsCountPromise: Promise<number> | undefined;
    let totalPointsPromise: Promise<number> | undefined;
    let perfectScorePromise: Promise<boolean> | undefined;
    const passedTestsInCategoryPromises = new Map<string, Promise<number>>();

    const metrics = {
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

    const newlyAwarded: BadgeRow[] = [];

    for (const badge of candidates) {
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
        continue;
      }

      const inserted = await this.dbClient.db.transaction(async (tx) => {
        const award = await this.repository.awardBadge(tx, {
          userId,
          badgeId: badge.id,
          awardedBy: null,
          reason: null,
        });
        // Points are awarded ONLY when the insert actually inserted — a re-evaluation of
        // an already-held badge must never re-award points (this task's design
        // constraint; pinned by mutation-tested integration coverage).
        if (award.inserted && badge.pointsReward > 0) {
          await this.repository.awardBadgePoints(tx, {
            userId,
            badgeId: badge.id,
            points: badge.pointsReward,
          });
        }
        return award.inserted;
      });

      if (inserted) {
        newlyAwarded.push(badge);
      }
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
