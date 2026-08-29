import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, lt, sql } from 'drizzle-orm';

import type { DbClient } from '../../db/client';
import { DRIZZLE } from '../../db/db.constants';
import { certificate_templates, certificates } from '../../db/schema/certificates.schema';
import { media_assets } from '../../db/schema/media.schema';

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
 * `certificate-render-sweep.service.ts`). Reads only the snapshot columns
 * `docs/04-DATA-MODEL.md` § 8 marks as the certificate's own frozen record — never joins
 * out to `tests`/`test_attempts` for a "live" holder or issuer name (that is the whole
 * point of the snapshot columns; see `certificates.schema.ts`'s own header).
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
   * Links `pdf_media_id` only while it is still `NULL` — the other half of the
   * idempotency mechanism. Returns `true` only when THIS call set it; `false` when a
   * concurrent render already linked it first (harmless: with the deterministic object
   * key above, both calls resolve to the SAME media asset id anyway).
   */
  async linkPdfMedia(certificateId: string, mediaId: string): Promise<boolean> {
    const updated = await this.dbClient.db
      .update(certificates)
      .set({ pdfMediaId: mediaId })
      .where(and(eq(certificates.id, certificateId), isNull(certificates.pdfMediaId)))
      .returning({ id: certificates.id });
    return updated.length > 0;
  }

  /**
   * Catch-up sweep candidates: unrendered (`pdf_media_id IS NULL`), never revoked
   * (`revoked_at IS NULL` — a certificate revoked before it was ever rendered is skipped
   * forever, this task's own design ruling: "nothing to download for a revoked cert"),
   * issued at least `minAgeMinutes` ago (gives a normal direct `enqueueRender` job time to
   * finish first), oldest first, capped at `batchSize`.
   */
  async findStaleUnrenderedIds(minAgeMinutes: number, batchSize: number): Promise<string[]> {
    const rows = await this.dbClient.db
      .select({ id: certificates.id })
      .from(certificates)
      .where(
        and(
          isNull(certificates.pdfMediaId),
          isNull(certificates.revokedAt),
          lt(certificates.issuedAt, sql`now() - make_interval(mins => ${minAgeMinutes})`),
        ),
      )
      .orderBy(certificates.issuedAt)
      .limit(batchSize);
    return rows.map((row) => row.id);
  }
}
