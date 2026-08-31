import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { content_items } from '../db/schema/content.schema';
import { library_items } from '../db/schema/library.schema';
import { tests } from '../db/schema/assessment.schema';
import { learning_paths } from '../db/schema/paths.schema';
import { test_attempts } from '../db/schema/attempts.schema';
import { teacher_applications, user_profiles, user_roles } from '../db/schema/identity.schema';
import { reports } from '../db/schema/moderation.schema';

const GRADED_ATTEMPT_STATUSES = ['submitted', 'expired'] as const;

export type AdminUserCountsRow = {
  total: number;
  students: number;
  teachers: number;
};

export type AdminContentCountsRow = {
  published: number;
  inReview: number;
};

export type AdminAttemptCountsRow = {
  graded: number;
  passed: number;
};

/**
 * `GET /admin/stats` reads (docs/05-API.md § Moderation (admin panel), moderator).
 * Every count here is computed on the fly, never cached (`AGENTS.md` hard rule 7) — see
 * `packages/contracts/src/admin.ts`'s `adminStatsResponseSchema` header comment for the
 * exact derivation each field below implements.
 */
@Injectable()
export class AdminStatsRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  /** `total` — every `user_profiles` row (one per `auth_user`, `04-DATA-MODEL.md` § 1).
   * Partition (owner-ruled 2026-08-31): `teachers` — distinct users holding the
   * `teacher` role (`user_roles` primary-keys on `(user_id, role)`, so `COUNT(*)` here
   * is already per-user distinct, no dedupe needed); `students` — everyone else,
   * `total - teachers`. Roles stay additive in storage (a verified teacher keeps their
   * `student` row, `04-DATA-MODEL.md` § 1), but this dashboard breakdown is deliberately
   * a partition so `total` always equals `students + teachers`, matching the `content`/
   * `attempts` cards on the same screen. */
  async countUsers(): Promise<AdminUserCountsRow> {
    const [[totalRow], [teachersRow]] = await Promise.all([
      this.dbClient.db.select({ count: sql<number>`count(*)::int` }).from(user_profiles),
      this.dbClient.db
        .select({ count: sql<number>`count(*)::int` })
        .from(user_roles)
        .where(eq(user_roles.role, 'teacher')),
    ]);
    const total = totalRow?.count ?? 0;
    const teachers = teachersRow?.count ?? 0;
    return {
      total,
      students: total - teachers,
      teachers,
    };
  }

  /** `content_items` only — `published` vs `in_review`, soft-deleted rows excluded. */
  async countContent(): Promise<AdminContentCountsRow> {
    const [row] = await this.dbClient.db
      .select({
        published: sql<number>`count(*) filter (where ${content_items.status} = 'published')::int`,
        inReview: sql<number>`count(*) filter (where ${content_items.status} = 'in_review')::int`,
      })
      .from(content_items)
      .where(isNull(content_items.deletedAt));
    return row ?? { published: 0, inReview: 0 };
  }

  /** `test_attempts` in the GRADED population (`submitted`/`expired`) only — the same
   * scope `TestAnalyticsRepository.findTotals` uses for a single test, here ungrouped
   * across every test. */
  async countAttempts(): Promise<AdminAttemptCountsRow> {
    const [row] = await this.dbClient.db
      .select({
        graded: sql<number>`count(*)::int`,
        passed: sql<number>`count(*) filter (where ${test_attempts.passed} = true)::int`,
      })
      .from(test_attempts)
      .where(inArray(test_attempts.status, GRADED_ATTEMPT_STATUSES));
    return row ?? { graded: 0, passed: 0 };
  }

  /** `moderationQueueDepth` — `in_review` across the same four target tables `GET
   * /moderation/queue` unifies, plus pending `teacher_applications` and open `reports`
   * (`packages/contracts/src/admin.ts`'s `adminStatsResponseSchema` header comment). */
  async countModerationQueueDepth(): Promise<number> {
    const [[contentRow], [libraryRow], [testsRow], [pathsRow], [applicationsRow], [reportsRow]] =
      await Promise.all([
        this.dbClient.db
          .select({ count: sql<number>`count(*)::int` })
          .from(content_items)
          .where(and(eq(content_items.status, 'in_review'), isNull(content_items.deletedAt))),
        this.dbClient.db
          .select({ count: sql<number>`count(*)::int` })
          .from(library_items)
          .where(and(eq(library_items.status, 'in_review'), isNull(library_items.deletedAt))),
        this.dbClient.db
          .select({ count: sql<number>`count(*)::int` })
          .from(tests)
          .where(and(eq(tests.status, 'in_review'), isNull(tests.deletedAt))),
        this.dbClient.db
          .select({ count: sql<number>`count(*)::int` })
          .from(learning_paths)
          .where(and(eq(learning_paths.status, 'in_review'), isNull(learning_paths.deletedAt))),
        this.dbClient.db
          .select({ count: sql<number>`count(*)::int` })
          .from(teacher_applications)
          .where(eq(teacher_applications.status, 'pending')),
        this.dbClient.db
          .select({ count: sql<number>`count(*)::int` })
          .from(reports)
          .where(eq(reports.status, 'open')),
      ]);

    return (
      (contentRow?.count ?? 0) +
      (libraryRow?.count ?? 0) +
      (testsRow?.count ?? 0) +
      (pathsRow?.count ?? 0) +
      (applicationsRow?.count ?? 0) +
      (reportsRow?.count ?? 0)
    );
  }
}
