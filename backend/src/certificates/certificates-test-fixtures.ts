import { eq } from 'drizzle-orm';

import type { DbClient } from '../db/client';
import { seedGradingFixture } from '../attempts/attempts-test-fixtures';
import { tests, test_translations } from '../db/schema/assessment.schema';
import { test_attempts } from '../db/schema/attempts.schema';
import { certificate_templates } from '../db/schema/certificates.schema';

/**
 * Test-only fixture for `certificates.integration.test.ts`: a real `tests` row that
 * `grants_certificate`, with a real `test_translations` title and a real terminal,
 * PASSING `test_attempts` row — everything `CertificatesService#issueForAttempt` needs.
 *
 * Reuses `attempts/attempts-test-fixtures.ts#seedGradingFixture` (T6-E2's shared
 * Testcontainers fixture builder, already on `scripts/guards.sh`'s
 * `secret_column_allowlist`) rather than duplicating its ~200 lines of question/option
 * seeding here — this module's own directory is NOT covered by that guard, so a
 * duplicate would seed the same secret columns with nothing watching it. Only IMPORTS
 * the existing builder; does not modify `backend/src/attempts/**` (this task's file
 * scope).
 *
 * `seedGradingFixture` hardcodes `passed: false` for any non-`in_progress` status (its
 * own contract, T6-E2), and writes no `test_translations` row and no `grants_certificate`
 * flag at all (T6-E2 predates certificates). This fixture corrects/adds exactly those
 * three things with direct, targeted UPDATEs/INSERTs afterward — not a fork of the
 * builder, a thin certificate-specific layer on top of it.
 */
export async function seedPassingCertificateAttempt(
  client: DbClient,
  params: {
    suffix: string;
    scorePercent?: string;
    passScorePercent?: string;
    title?: string;
    originalLocale?: 'uz' | 'ru' | 'en';
  },
): Promise<{
  testId: string;
  teacherId: string;
  studentId: string;
  attemptId: string;
  templateId: string;
}> {
  const originalLocale = params.originalLocale ?? 'uz';

  const fixture = await seedGradingFixture(client, {
    suffix: params.suffix,
    status: 'submitted',
    passScorePercent: params.passScorePercent ?? '60.00',
    questions: [{ type: 'single_choice', pointsPossible: 1, options: [true, false] }],
  });

  const [template] = await client.db
    .insert(certificate_templates)
    .values({ name: `T6 fixture template ${params.suffix}`, layout: {}, isSystem: false })
    .returning({ id: certificate_templates.id });
  if (!template) {
    throw new Error('certificate_templates insert returned no row');
  }

  await client.db
    .update(tests)
    .set({ grantsCertificate: true, certificateTemplateId: template.id, originalLocale })
    .where(eq(tests.id, fixture.testId));

  await client.db.insert(test_translations).values({
    testId: fixture.testId,
    locale: originalLocale,
    title: params.title ?? `Certificate fixture title ${params.suffix}`,
    slug: `certificate-fixture-${params.suffix}`,
  });

  const scorePercent = params.scorePercent ?? '85.00';
  await client.db
    .update(test_attempts)
    .set({ passed: true, scorePercent })
    .where(eq(test_attempts.id, fixture.attemptId));

  // `seedGradingFixture` creates the teacher but doesn't return its id — read it back off
  // the `tests` row it just wrote (`authorId`), rather than duplicating its user-insert.
  const [testRow] = await client.db
    .select({ authorId: tests.authorId })
    .from(tests)
    .where(eq(tests.id, fixture.testId))
    .limit(1);
  if (!testRow) {
    throw new Error(`seedPassingCertificateAttempt: no tests row ${fixture.testId}`);
  }

  return {
    testId: fixture.testId,
    teacherId: testRow.authorId,
    studentId: fixture.studentId,
    attemptId: fixture.attemptId,
    templateId: template.id,
  };
}

/**
 * A bare system-default `certificate_templates` row for manual-issue tests that omit
 * `templateId` — mirrors this task's own note: "integration tests create their own
 * template row" (the system default is seeded by a later task, not this one).
 *
 * Reuses an existing `is_system` row if one is already there, rather than inserting a
 * fresh one on every call: this fixture is called many times across the same integration
 * suite (and shares a database with other suites), and `CertificatesRepository
 * #findSystemDefaultTemplateId` only picks ONE row when several `is_system` rows exist.
 * Reusing keeps that pick meaningful in tests instead of merely deterministic-but-stale.
 */
export async function seedSystemDefaultTemplate(client: DbClient): Promise<string> {
  const [existing] = await client.db
    .select({ id: certificate_templates.id })
    .from(certificate_templates)
    .where(eq(certificate_templates.isSystem, true))
    .limit(1);
  if (existing) {
    return existing.id;
  }

  const [row] = await client.db
    .insert(certificate_templates)
    .values({ name: 'T6 system default fixture', layout: {}, isSystem: true })
    .returning({ id: certificate_templates.id });
  if (!row) {
    throw new Error('certificate_templates insert returned no row');
  }
  return row.id;
}
