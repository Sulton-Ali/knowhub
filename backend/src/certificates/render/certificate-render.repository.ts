import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, lt, notExists, or, sql } from 'drizzle-orm';

import type { DbClient } from '../../db/client';
import { DRIZZLE } from '../../db/db.constants';
import { tests } from '../../db/schema/assessment.schema';
import { test_attempts } from '../../db/schema/attempts.schema';
import {
  certificate_issuance_failures,
  certificate_templates,
  certificates,
} from '../../db/schema/certificates.schema';
import { media_assets } from '../../db/schema/media.schema';

/** Bounded so a pathological error message (a stack trace concatenated in, or a thrown
 * non-Error's `String(...)` form) never grows `last_render_error`/`last_error`
 * unboundedly. Shared by `recordRenderFailure` and `recordIssuanceFailure`. */
const RENDER_ERROR_MAX_LENGTH = 500;

function truncateErrorMessage(errorMessage: string): string {
  return errorMessage.length > RENDER_ERROR_MAX_LENGTH
    ? `${errorMessage.slice(0, RENDER_ERROR_MAX_LENGTH)}…`
    : errorMessage;
}

export type RenderableCertificateRow = {
  id: string;
  code: string;
  userId: string;
  holderName: string;
  titleSnapshot: string;
  issuerName: string;
  scorePercent: string | null;
  issuedAt: Date;
  revokedAt: Date | null;
  pdfMediaId: string | null;
  templateId: string;
};

export type TemplateRenderRow = {
  layout: unknown;
  backgroundMediaId: string | null;
};

export type MediaAssetForRender = {
  objectKey: string;
  mimeType: string;
};

/**
 * DB access for the `certificate.render` worker (`certificate-render.service.ts`,
 * `certificate-render-sweep.service.ts`). The render-facing methods (`findRenderable` and
 * friends) read only the snapshot columns `docs/04-DATA-MODEL.md` § 8 marks as the
 * certificate's own frozen record — never joining out to `tests`/`test_attempts` for a
 * "live" holder or issuer name (that is the whole point of the snapshot columns; see
 * `certificates.schema.ts`'s own header). `findAttemptsMissingCertificates` is the one
 * exception, by necessity: reconciliation (T8 fix-pass MAJOR 3) has no certificate row yet
 * to read a snapshot from — it exists to FIND the attempts that need one, reading only
 * non-secret `test_attempts` columns (see that method's own doc comment).
 */
@Injectable()
export class CertificateRenderRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  async findRenderable(certificateId: string): Promise<RenderableCertificateRow | undefined> {
    const [row] = await this.dbClient.db
      .select({
        id: certificates.id,
        code: certificates.code,
        userId: certificates.userId,
        holderName: certificates.holderName,
        titleSnapshot: certificates.titleSnapshot,
        issuerName: certificates.issuerName,
        scorePercent: certificates.scorePercent,
        issuedAt: certificates.issuedAt,
        revokedAt: certificates.revokedAt,
        pdfMediaId: certificates.pdfMediaId,
        templateId: certificates.templateId,
      })
      .from(certificates)
      .where(eq(certificates.id, certificateId))
      .limit(1);
    return row;
  }

  async findTemplateForRender(templateId: string): Promise<TemplateRenderRow | undefined> {
    const [row] = await this.dbClient.db
      .select({
        layout: certificate_templates.layout,
        backgroundMediaId: certificate_templates.backgroundMediaId,
      })
      .from(certificate_templates)
      .where(eq(certificate_templates.id, templateId))
      .limit(1);
    return row;
  }

  async findMediaAssetForRender(mediaId: string): Promise<MediaAssetForRender | undefined> {
    const [row] = await this.dbClient.db
      .select({ objectKey: media_assets.objectKey, mimeType: media_assets.mimeType })
      .from(media_assets)
      .where(eq(media_assets.id, mediaId))
      .limit(1);
    return row;
  }

  /**
   * `INSERT ... ON CONFLICT (object_key) DO UPDATE` — half of this task's idempotency
   * mechanism (see `certificate-render.constants.ts#certificatePdfObjectKey`'s own
   * comment). Two overlapping renders of the SAME certificate (a job retry racing the
   * catch-up sweep, or two sweep ticks) always target the same deterministic object key,
   * so this always returns the SAME `media_assets` row id rather than creating a second
   * one — no orphan asset, ever. `owner_id` is the certificate's HOLDER, not the issuing
   * teacher: `media_assets.owner_id` cascades on the referenced `auth_user` row being
   * deleted, and `certificates.user_id` is `ON DELETE RESTRICT` — a holder can never be
   * deleted while they still hold a certificate, so this ownership choice can never
   * orphan-cascade the PDF away underneath a live `pdf_media_id` link. The issuing
   * teacher's account carries no such restriction (`certificates.issued_by` is also
   * `RESTRICT`, but that is a separate column from this one).
   */
  async upsertRenderedMediaAsset(input: {
    ownerId: string;
    objectKey: string;
    mimeType: string;
    byteSize: number;
  }): Promise<string> {
    const [row] = await this.dbClient.db
      .insert(media_assets)
      .values({
        ownerId: input.ownerId,
        objectKey: input.objectKey,
        mimeType: input.mimeType,
        byteSize: input.byteSize,
        status: 'ready',
      })
      .onConflictDoUpdate({
        target: media_assets.objectKey,
        set: {
          mimeType: input.mimeType,
          byteSize: input.byteSize,
          status: 'ready',
          failureReason: null,
        },
      })
      .returning({ id: media_assets.id });
    if (row === undefined) {
      throw new Error('certificate render: media_assets upsert returned no row');
    }
    return row.id;
  }

  /**
   * Links `pdf_media_id` only while it is still `NULL` AND the certificate is still not
   * revoked — the other half of the idempotency mechanism, plus the revoke/render TOCTOU
   * close (T8 fix-pass MINOR 4, `docs/04-DATA-MODEL.md` § 8's own note on the precise
   * guarantee). `render()` checks `revoked_at IS NULL` early, but a revoke can land after
   * that read and before this call — narrowing the `UPDATE`'s own `WHERE` the same way
   * `pdf_media_id IS NULL` already does means a revoke landing mid-render still wins:
   * `pdf_media_id` stays `NULL` forever for that certificate, even though the PDF bytes may
   * already have been uploaded to MinIO under its object key (an orphan, never a served
   * one). Returns `true` only when THIS call set it; `false` when a concurrent render
   * already linked it first, OR the certificate was revoked before this call landed
   * (harmless in the first case: with the deterministic object key above, both calls
   * resolve to the SAME media asset id anyway).
   */
  async linkPdfMedia(certificateId: string, mediaId: string): Promise<boolean> {
    const updated = await this.dbClient.db
      .update(certificates)
      .set({ pdfMediaId: mediaId })
      .where(
        and(
          eq(certificates.id, certificateId),
          isNull(certificates.pdfMediaId),
          isNull(certificates.revokedAt),
        ),
      )
      .returning({ id: certificates.id });
    return updated.length > 0;
  }

  /**
   * Records one FINAL render failure (T8 fix-pass MAJOR 2) — never a per-attempt count.
   * Callers: `CertificateRenderProcessor`'s `@OnWorkerEvent('failed')` handler, only once
   * BullMQ's own `attempts` are exhausted for a job; `CertificateRenderSweepService`'s
   * per-candidate catch, once per failed direct sweep attempt (which has no BullMQ retry of
   * its own). `errorMessage` is truncated — see `RENDER_ERROR_MAX_LENGTH` above.
   */
  async recordRenderFailure(certificateId: string, errorMessage: string): Promise<void> {
    const truncated = truncateErrorMessage(errorMessage);
    await this.dbClient.db
      .update(certificates)
      .set({
        renderFailureCount: sql`${certificates.renderFailureCount} + 1`,
        lastRenderError: truncated,
      })
      .where(eq(certificates.id, certificateId));
  }

  /**
   * Catch-up sweep candidates: unrendered (`pdf_media_id IS NULL`), never revoked
   * (`revoked_at IS NULL` — a certificate revoked before it was ever rendered is skipped
   * forever, this task's own design ruling: "nothing to download for a revoked cert"),
   * issued at least `minAgeMinutes` ago (gives a normal direct `enqueueRender` job time to
   * finish first), NOT poisoned (`render_failure_count < maxFailures` — T8 fix-pass MAJOR
   * 2: a certificate that can never render must stop being re-selected, or it starves this
   * oldest-first `LIMIT batchSize` batch for every certificate behind it forever), oldest
   * first, capped at `batchSize`.
   */
  async findStaleUnrenderedIds(
    minAgeMinutes: number,
    batchSize: number,
    maxFailures: number,
  ): Promise<string[]> {
    const rows = await this.dbClient.db
      .select({ id: certificates.id })
      .from(certificates)
      .where(
        and(
          isNull(certificates.pdfMediaId),
          isNull(certificates.revokedAt),
          lt(certificates.issuedAt, sql`now() - make_interval(mins => ${minAgeMinutes})`),
          lt(certificates.renderFailureCount, maxFailures),
        ),
      )
      .orderBy(certificates.issuedAt)
      .limit(batchSize);
    return rows.map((row) => row.id);
  }

  /**
   * Observability companion to `findStaleUnrenderedIds` (T8 fix-pass MAJOR 2): counts
   * candidates that would otherwise be stale-and-due but are excluded for being poisoned,
   * so the sweep can log a loud one-liner — a poisoned row is, by design, never surfaced by
   * `findStaleUnrenderedIds` again on its own, so without this count it would silently
   * vanish from view rather than showing up as "still broken, still skipped".
   */
  async countStalePoisoned(minAgeMinutes: number, maxFailures: number): Promise<number> {
    const [row] = await this.dbClient.db
      .select({ count: sql<number>`count(*)::int` })
      .from(certificates)
      .where(
        and(
          isNull(certificates.pdfMediaId),
          isNull(certificates.revokedAt),
          lt(certificates.issuedAt, sql`now() - make_interval(mins => ${minAgeMinutes})`),
          sql`${certificates.renderFailureCount} >= ${maxFailures}`,
        ),
      );
    return row?.count ?? 0;
  }

  /**
   * Reconciliation candidates (T8 fix-pass MAJOR 3, review finding on T7): a passing
   * terminal attempt (`status IN ('submitted', 'expired')`, `passed = true`) on a
   * `grants_certificate` test, graded at least `minAgeMinutes` ago (giving T7's own
   * post-commit `issueForAttempt` call time to finish first), with no matching
   * `certificates` row for `(user_id, test_id, attempt_id)` yet, NOT poisoned
   * (`certificate_issuance_failures.failure_count < maxFailures` — T8 third fix-pass
   * MAJOR B, the same "a row that can never issue must stop being re-selected forever"
   * reasoning `certificates.render_failure_count` already applies to the render half; see
   * that column's own doc comment). Mirrors `CertificatesRepository#findSafeAttempt`'s
   * projection discipline — only non-secret `test_attempts` columns are touched (`id`,
   * `status`, `passed`, `graded_at`, plus the join key columns), and this file names no
   * table `scripts/guards.sh` protects. Returns attempt ids only; the caller re-reads
   * through `CertificatesService#issueForAttempt`, which re-validates everything from
   * scratch.
   */
  async findAttemptsMissingCertificates(
    minAgeMinutes: number,
    batchSize: number,
    maxFailures: number,
  ): Promise<string[]> {
    const rows = await this.dbClient.db
      .select({ id: test_attempts.id })
      .from(test_attempts)
      .innerJoin(tests, eq(tests.id, test_attempts.testId))
      .where(
        and(
          or(eq(test_attempts.status, 'submitted'), eq(test_attempts.status, 'expired')),
          eq(test_attempts.passed, true),
          eq(tests.grantsCertificate, true),
          lt(test_attempts.gradedAt, sql`now() - make_interval(mins => ${minAgeMinutes})`),
          notExists(
            this.dbClient.db
              .select({ one: sql`1` })
              .from(certificates)
              .where(
                and(
                  eq(certificates.userId, test_attempts.userId),
                  eq(certificates.testId, test_attempts.testId),
                  eq(certificates.attemptId, test_attempts.id),
                ),
              ),
          ),
          notExists(
            this.dbClient.db
              .select({ one: sql`1` })
              .from(certificate_issuance_failures)
              .where(
                and(
                  eq(certificate_issuance_failures.attemptId, test_attempts.id),
                  sql`${certificate_issuance_failures.failureCount} >= ${maxFailures}`,
                ),
              ),
          ),
        ),
      )
      .orderBy(test_attempts.gradedAt)
      .limit(batchSize);
    return rows.map((row) => row.id);
  }

  /**
   * Observability companion to `findAttemptsMissingCertificates`, mirroring
   * `countStalePoisoned` for the reconciliation half (T8 third fix-pass MAJOR B) — a
   * poisoned attempt is, by design, never surfaced by `findAttemptsMissingCertificates`
   * again on its own, so without this it would silently vanish from view.
   */
  async countReconciliationPoisoned(minAgeMinutes: number, maxFailures: number): Promise<number> {
    const [row] = await this.dbClient.db
      .select({ count: sql<number>`count(*)::int` })
      .from(test_attempts)
      .innerJoin(tests, eq(tests.id, test_attempts.testId))
      .innerJoin(
        certificate_issuance_failures,
        eq(certificate_issuance_failures.attemptId, test_attempts.id),
      )
      .where(
        and(
          or(eq(test_attempts.status, 'submitted'), eq(test_attempts.status, 'expired')),
          eq(test_attempts.passed, true),
          eq(tests.grantsCertificate, true),
          lt(test_attempts.gradedAt, sql`now() - make_interval(mins => ${minAgeMinutes})`),
          sql`${certificate_issuance_failures.failureCount} >= ${maxFailures}`,
          notExists(
            this.dbClient.db
              .select({ one: sql`1` })
              .from(certificates)
              .where(
                and(
                  eq(certificates.userId, test_attempts.userId),
                  eq(certificates.testId, test_attempts.testId),
                  eq(certificates.attemptId, test_attempts.id),
                ),
              ),
          ),
        ),
      );
    return row?.count ?? 0;
  }

  /**
   * Records one reconciliation issuance failure for an attempt (T8 third fix-pass MAJOR
   * B) — the reconciliation counterpart to `recordRenderFailure`. Every failed
   * `issueForAttempt` call from the sweep counts (there is no BullMQ retry on this path;
   * each 15-minute tick already is one attempt), `ON CONFLICT` upserting the counter.
   * `errorMessage` is truncated — see `RENDER_ERROR_MAX_LENGTH` above.
   */
  async recordIssuanceFailure(attemptId: string, errorMessage: string): Promise<void> {
    const truncated = truncateErrorMessage(errorMessage);
    await this.dbClient.db
      .insert(certificate_issuance_failures)
      .values({ attemptId, failureCount: 1, lastError: truncated })
      .onConflictDoUpdate({
        target: certificate_issuance_failures.attemptId,
        set: {
          failureCount: sql`${certificate_issuance_failures.failureCount} + 1`,
          lastError: truncated,
          updatedAt: sql`now()`,
        },
      });
  }

  /**
   * Clears a durable issuance-failure row once its attempt's certificate has finally been
   * issued (T8 third fix-pass MAJOR B) — a no-op (`DELETE` matching zero rows) for an
   * attempt that never failed reconciliation in the first place.
   */
  async clearIssuanceFailure(attemptId: string): Promise<void> {
    await this.dbClient.db
      .delete(certificate_issuance_failures)
      .where(eq(certificate_issuance_failures.attemptId, attemptId));
  }
}
