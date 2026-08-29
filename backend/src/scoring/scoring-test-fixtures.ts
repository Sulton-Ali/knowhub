import { randomUUID } from 'node:crypto';

import type { AttemptStatus, PointSource } from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { auth_user } from '../db/schema/auth.schema';
import { tests } from '../db/schema/assessment.schema';
import { test_attempts } from '../db/schema/attempts.schema';
import { certificate_templates, certificates } from '../db/schema/certificates.schema';
import { user_profiles } from '../db/schema/identity.schema';
import { leaderboard_entries, point_events } from '../db/schema/scoring.schema';
import { categories } from '../db/schema/taxonomy.schema';

/** Test-only fixture helpers for `scoring`'s Testcontainers suites — deliberately minimal:
 * `scoring.rebuild` only ever reads `user_id`/`test_id`/`status`/`passed` off
 * `test_attempts`, so these fixtures skip the whole question/answer machinery
 * `attempts-test-fixtures.ts` builds for grading tests. */

/**
 * Inserts a fixture `auth_user` AND its `user_profiles` row (`status` defaults to
 * `active`), mirroring `create-better-auth.ts`'s signup hook, which provisions both for
 * every real user. `LeaderboardReadRepository.listEntries` INNER joins `user_profiles`
 * and requires `status = 'active'` (owner ruling, 2026-08-29) — a fixture user without a
 * profile row would silently never appear on a leaderboard.
 *
 * `name` defaults to `id` (a stable, collision-free value for fixtures that don't care
 * about display), but callers proving `displayName` hydration should pass a name that is
 * OBVIOUSLY not the id — otherwise a test that reads `id` back out of `displayName` can't
 * tell hydration apart from a bug that just echoes the id.
 */
export async function insertUser(
  client: DbClient,
  id: string,
  options?: { name?: string; status?: (typeof user_profiles.$inferInsert)['status'] },
): Promise<string> {
  const [user] = await client.db
    .insert(auth_user)
    .values({ id, name: options?.name ?? id, email: `${id}@example.com` })
    .returning({ id: auth_user.id });
  if (!user) {
    throw new Error(`failed to insert test auth_user ${id}`);
  }
  await client.db.insert(user_profiles).values({
    userId: id,
    firstName: 'Fixture',
    lastName: 'User',
    status: options?.status ?? 'active',
  });
  return user.id;
}

/** A minimal published-shape `tests` row — `pointsReward` defaults to 10, matching the
 * points a passing `point_events` row this fixture set inserts alongside it. */
export async function insertTest(
  client: DbClient,
  params: { suffix: string; authorId: string; pointsReward?: number },
): Promise<string> {
  const [category] = await client.db.select({ id: categories.id }).from(categories).limit(1);
  if (!category) {
    throw new Error('seed category missing');
  }
  const [testRow] = await client.db
    .insert(tests)
    .values({
      authorId: params.authorId,
      categoryId: category.id,
      originalLocale: 'uz',
      questionCount: 1,
      pointsReward: params.pointsReward ?? 10,
    })
    .returning({ id: tests.id });
  if (!testRow) {
    throw new Error('tests insert returned no row');
  }
  return testRow.id;
}

/** A graded-shape `test_attempts` row. `status: 'in_progress'` leaves `scorePercent`/
 * `passed` NULL (the default); any other status sets both, satisfying `graded_has_score`. */
export async function insertAttempt(
  client: DbClient,
  params: {
    testId: string;
    userId: string;
    attemptNo: number;
    status: AttemptStatus;
    passed?: boolean;
  },
): Promise<string> {
  const graded = params.status !== 'in_progress' && params.status !== 'abandoned';
  const [attempt] = await client.db
    .insert(test_attempts)
    .values({
      testId: params.testId,
      userId: params.userId,
      attemptNo: params.attemptNo,
      status: params.status,
      locale: 'uz',
      pointsPossible: 1,
      ...(graded
        ? { scorePercent: params.passed ? '100.00' : '0.00', passed: params.passed ?? false }
        : {}),
    })
    .returning({ id: test_attempts.id });
  if (!attempt) {
    throw new Error('test_attempts insert returned no row');
  }
  return attempt.id;
}

export async function insertPointEvent(
  client: DbClient,
  params: {
    userId: string;
    sourceType: PointSource;
    sourceId?: string | null;
    points: number;
  },
): Promise<void> {
  await client.db.insert(point_events).values({
    userId: params.userId,
    sourceType: params.sourceType,
    sourceId: params.sourceId ?? null,
    points: params.points,
  });
}

/** Inserts a `leaderboard_entries` row directly — a stand-in for the hourly
 * materialisation job, which lives in `leaderboard-materialise.repository.ts` and is out
 * of scope for the `/me/stats` rank read this fixture supports. Defaults `scope: 'global'`
 * / `period: 'all_time'`, the only partition `ScoringRepository.findGlobalRank` reads.
 * `scope`/`period` are overridable so a test can plant a decoy row in a DIFFERENT
 * partition for the same user, to prove `findGlobalRank` doesn't pick it up. */
export async function insertLeaderboardEntry(
  client: DbClient,
  params: {
    userId: string;
    rank: number;
    points?: number;
    scope?: string;
    period?: string;
  },
): Promise<void> {
  await client.db.insert(leaderboard_entries).values({
    scope: params.scope ?? 'global',
    period: params.period ?? 'all_time',
    userId: params.userId,
    rank: params.rank,
    points: params.points ?? 0,
  });
}

export async function insertCertificateTemplate(
  client: DbClient,
  params: { ownerId: string },
): Promise<string> {
  const [template] = await client.db
    .insert(certificate_templates)
    .values({ ownerId: params.ownerId, name: 'fixture template', layout: {} })
    .returning({ id: certificate_templates.id });
  if (!template) {
    throw new Error('certificate_templates insert returned no row');
  }
  return template.id;
}

export async function insertCertificate(
  client: DbClient,
  params: {
    userId: string;
    issuedBy: string;
    templateId: string;
    revoked?: boolean;
  },
): Promise<string> {
  const [cert] = await client.db
    .insert(certificates)
    .values({
      code: randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase(),
      userId: params.userId,
      issuedBy: params.issuedBy,
      templateId: params.templateId,
      holderName: 'Fixture Holder',
      titleSnapshot: 'Fixture Title',
      issuerName: 'Fixture Issuer',
      ...(params.revoked ? { revokedAt: new Date() } : {}),
    })
    .returning({ id: certificates.id });
  if (!cert) {
    throw new Error('certificates insert returned no row');
  }
  return cert.id;
}
