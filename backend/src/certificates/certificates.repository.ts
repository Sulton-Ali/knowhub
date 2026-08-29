import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, isNull, lt, or, sql } from 'drizzle-orm';

import type { LocaleCode } from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { auth_user } from '../db/schema/auth.schema';
import { tests, test_translations } from '../db/schema/assessment.schema';
import { test_attempts } from '../db/schema/attempts.schema';
import { certificate_templates, certificates } from '../db/schema/certificates.schema';
import { user_profiles } from '../db/schema/identity.schema';
import { media_assets } from '../db/schema/media.schema';
import { generateCertificateCode } from './certificate-code';
import { CERTIFICATE_CODE_MAX_GENERATION_ATTEMPTS } from './certificates.constants';

export type CertificateRow = typeof certificates.$inferSelect;

/** The columns `issueForAttempt` needs off `test_attempts` — never a secret column, and
 * this file never names `backend/src/attempts/**`'s protected tables at all. */
export type SafeAttemptRow = {
  id: string;
  userId: string;
  testId: string;
  status: 'in_progress' | 'submitted' | 'expired' | 'abandoned';
  passed: boolean | null;
  scorePercent: string | null;
};

export type CertificateTestRow = {
  id: string;
  authorId: string;
  grantsCertificate: boolean;
  certificateTemplateId: string | null;
  originalLocale: LocaleCode;
};

export type TestTranslationTitleRow = {
  locale: LocaleCode;
  title: string;
};

export type InsertCertificateInput = {
  userId: string;
  testId: string | null;
  attemptId: string | null;
  issuedBy: string;
  templateId: string;
  holderName: string;
  titleSnapshot: string;
  issuerName: string;
  scorePercent: string | null;
  expiresAt: Date | null;
};

export type MineCursorAfter = { issuedAt: Date; id: string };

/**
 * `error.code === '23505'` on `certificates_code_unique` — same detection shape as
 * `library.repository.ts#isUrlHashUniqueViolation`. A `23505` whose `constraint` name is
 * unknown (missing, or a DIFFERENT constraint entirely) must return `false`, not `true`:
 * the callers below treat a `true` result as "retry with a fresh code", so matching an
 * unrelated violation would burn a retry attempt on an error a fresh code can never fix,
 * and would eventually surface the wrong ("exceeded max attempts") message instead of the
 * real one. A standalone function (not a class method) so it can be unit-tested directly,
 * without a database.
 */
export function isCodeUniqueViolation(error: unknown): boolean {
  const candidates: unknown[] = [error];
  if (typeof error === 'object' && error !== null && 'cause' in error) {
    candidates.push((error as { cause: unknown }).cause);
  }
  for (const candidate of candidates) {
    if (
      typeof candidate === 'object' &&
      candidate !== null &&
      'code' in candidate &&
      (candidate as { code: string }).code === '23505' &&
      (candidate as { constraint?: string }).constraint === 'certificates_code_unique'
    ) {
      return true;
    }
  }
  return false;
}

@Injectable()
export class CertificatesRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  /**
   * Auto-issue path (`issueForAttempt`). `ON CONFLICT (user_id, test_id, attempt_id) DO
   * NOTHING` makes a retried call idempotent — a conflict means a certificate for this
   * attempt already exists, so this re-reads and returns THAT row rather than erroring.
   * A `certificates_code_unique` collision (a different constraint) is NOT swallowed by
   * `onConflictDoNothing`'s target — it throws, is caught below, and retries with a
   * fresh code.
   */
  async insertForAttempt(input: InsertCertificateInput): Promise<CertificateRow> {
    if (input.testId === null || input.attemptId === null) {
      throw new Error(
        'insertForAttempt: testId and attemptId are required for the auto-issue path',
      );
    }
    const testId = input.testId;
    const attemptId = input.attemptId;

    for (let attempt = 0; attempt < CERTIFICATE_CODE_MAX_GENERATION_ATTEMPTS; attempt++) {
      const code = generateCertificateCode();
      try {
        const [row] = await this.dbClient.db
          .insert(certificates)
          .values({ ...input, code })
          .onConflictDoNothing({
            target: [certificates.userId, certificates.testId, certificates.attemptId],
          })
          .returning();
        if (row !== undefined) {
          return row;
        }
        const existing = await this.findByUserTestAttempt(input.userId, testId, attemptId);
        if (existing !== undefined) {
          return existing;
        }
        // Conflict fired but the row is gone — certificates are never deleted in this
        // module, so this should be unreachable. Retry rather than return undefined.
      } catch (err) {
        if (isCodeUniqueViolation(err)) {
          continue;
        }
        throw err;
      }
    }
    throw new Error('certificates: exceeded max code-generation attempts (insertForAttempt)');
  }

  /** Manual-issue path. No natural DB-level idempotency target — replay protection is
   * the caller's Redis-backed `Idempotency-Key` (`certificates-idempotency.service.ts`). */
  async insertManual(input: InsertCertificateInput): Promise<CertificateRow> {
    for (let attempt = 0; attempt < CERTIFICATE_CODE_MAX_GENERATION_ATTEMPTS; attempt++) {
      const code = generateCertificateCode();
      try {
        const [row] = await this.dbClient.db
          .insert(certificates)
          .values({ ...input, code })
          .returning();
        if (row === undefined) {
          throw new Error('certificates: insertManual returned no row');
        }
        return row;
      } catch (err) {
        if (isCodeUniqueViolation(err)) {
          continue;
        }
        throw err;
      }
    }
    throw new Error('certificates: exceeded max code-generation attempts (insertManual)');
  }

  async findByUserTestAttempt(
    userId: string,
    testId: string,
    attemptId: string,
  ): Promise<CertificateRow | undefined> {
    const [row] = await this.dbClient.db
      .select()
      .from(certificates)
      .where(
        and(
          eq(certificates.userId, userId),
          eq(certificates.testId, testId),
          eq(certificates.attemptId, attemptId),
        ),
      )
      .limit(1);
    return row;
  }

  async findById(id: string): Promise<CertificateRow | undefined> {
    const [row] = await this.dbClient.db
      .select()
      .from(certificates)
      .where(eq(certificates.id, id))
      .limit(1);
    return row;
  }

  /** `code` is `citext` — an already-folded, uppercased input matches case-insensitively
   * without any extra `ilike`/`lower()` here. */
  async findByCode(foldedCode: string): Promise<CertificateRow | undefined> {
    const [row] = await this.dbClient.db
      .select()
      .from(certificates)
      .where(eq(certificates.code, foldedCode))
      .limit(1);
    return row;
  }

  /** Isolated on purpose (docs — this task's design note): a later optimisation may
   * batch this; callers must never let a failure here fail the read that triggered it. */
  async incrementVerificationCount(id: string): Promise<void> {
    await this.dbClient.db
      .update(certificates)
      .set({ verificationCount: sql`${certificates.verificationCount} + 1` })
      .where(eq(certificates.id, id));
  }

  /**
   * Revoke, idempotent: only touches a row with `revoked_at IS NULL`. A second call
   * matches zero rows and falls through to `findById`, so the FIRST revocation's
   * `revokedAt`/`revocationReason` are returned unchanged rather than overwritten
   * (owner ruling — double revoke is a 200 no-op, not a 409).
   */
  async revoke(id: string, reason: string, revokedAt: Date): Promise<CertificateRow | undefined> {
    const [updated] = await this.dbClient.db
      .update(certificates)
      .set({ revokedAt, revocationReason: reason })
      .where(and(eq(certificates.id, id), isNull(certificates.revokedAt)))
      .returning();
    if (updated !== undefined) {
      return updated;
    }
    return this.findById(id);
  }

  async listMineByUser(
    userId: string,
    limit: number,
    after?: MineCursorAfter,
  ): Promise<CertificateRow[]> {
    const baseWhere = eq(certificates.userId, userId);
    const cursorWhere =
      after === undefined
        ? baseWhere
        : and(
            baseWhere,
            or(
              lt(certificates.issuedAt, after.issuedAt),
              and(eq(certificates.issuedAt, after.issuedAt), lt(certificates.id, after.id)),
            ),
          );

    return this.dbClient.db
      .select()
      .from(certificates)
      .where(cursorWhere)
      .orderBy(desc(certificates.issuedAt), desc(certificates.id))
      .limit(limit);
  }

  async userExists(userId: string): Promise<boolean> {
    const [row] = await this.dbClient.db
      .select({ id: auth_user.id })
      .from(auth_user)
      .where(eq(auth_user.id, userId))
      .limit(1);
    return row !== undefined;
  }

  async templateExists(templateId: string): Promise<boolean> {
    const [row] = await this.dbClient.db
      .select({ id: certificate_templates.id })
      .from(certificate_templates)
      .where(eq(certificate_templates.id, templateId))
      .limit(1);
    return row !== undefined;
  }

  /** `ORDER BY` makes the pick deterministic when more than one `is_system` row exists
   * (should be exactly one in production; test fixtures across suites sharing a database
   * are the realistic way to get more than one) — oldest row wins, ties broken by `id`. */
  async findSystemDefaultTemplateId(): Promise<string | undefined> {
    const [row] = await this.dbClient.db
      .select({ id: certificate_templates.id })
      .from(certificate_templates)
      .where(eq(certificate_templates.isSystem, true))
      .orderBy(asc(certificate_templates.createdAt), asc(certificate_templates.id))
      .limit(1);
    return row?.id;
  }

  /** `auth_user.name` — the repo's display-name source (`content.repository.ts`'s
   * `listVerifiedTeachers`/`findVerifiedTeacherById` read the same column the same way). */
  async findDisplayName(userId: string): Promise<string | undefined> {
    const [row] = await this.dbClient.db
      .select({ name: auth_user.name })
      .from(auth_user)
      .where(eq(auth_user.id, userId))
      .limit(1);
    return row?.name;
  }

  async findProfileLocale(userId: string): Promise<LocaleCode | undefined> {
    const [row] = await this.dbClient.db
      .select({ locale: user_profiles.locale })
      .from(user_profiles)
      .where(eq(user_profiles.userId, userId))
      .limit(1);
    return row?.locale;
  }

  /** Never selects an answer-secrecy column — `id`/`userId`/`testId`/`status`/`passed`/
   * `scorePercent` only, and this file names no table `scripts/guards.sh` protects. */
  async findSafeAttempt(attemptId: string): Promise<SafeAttemptRow | undefined> {
    const [row] = await this.dbClient.db
      .select({
        id: test_attempts.id,
        userId: test_attempts.userId,
        testId: test_attempts.testId,
        status: test_attempts.status,
        passed: test_attempts.passed,
        scorePercent: test_attempts.scorePercent,
      })
      .from(test_attempts)
      .where(eq(test_attempts.id, attemptId))
      .limit(1);
    return row;
  }

  async findTestForCertificate(testId: string): Promise<CertificateTestRow | undefined> {
    const [row] = await this.dbClient.db
      .select({
        id: tests.id,
        authorId: tests.authorId,
        grantsCertificate: tests.grantsCertificate,
        certificateTemplateId: tests.certificateTemplateId,
        originalLocale: tests.originalLocale,
      })
      .from(tests)
      .where(eq(tests.id, testId))
      .limit(1);
    return row;
  }

  async findTestTranslationTitles(testId: string): Promise<TestTranslationTitleRow[]> {
    return this.dbClient.db
      .select({ locale: test_translations.locale, title: test_translations.title })
      .from(test_translations)
      .where(eq(test_translations.testId, testId));
  }

  async findMediaObjectKey(mediaId: string): Promise<string | undefined> {
    const [row] = await this.dbClient.db
      .select({ objectKey: media_assets.objectKey })
      .from(media_assets)
      .where(eq(media_assets.id, mediaId))
      .limit(1);
    return row?.objectKey;
  }
}
