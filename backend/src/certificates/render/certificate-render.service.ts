import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from '../../config/env.schema';
import { CertificateStorageService } from '../certificate-storage.service';
import { buildCertificatePdf, type CertificateBackgroundImage } from './certificate-pdf-builder';
import { generateCertificateQrPng } from './certificate-qr';
import {
  CERTIFICATE_PDF_CONTENT_TYPE,
  certificatePdfObjectKey,
} from './certificate-render.constants';
import { CertificateRenderRepository } from './certificate-render.repository';
import { certificateLayoutSchema } from './certificate-layout.schema';

/**
 * The `certificate.render` worker's actual work (T8 — docs/06-ROADMAP.md Phase 6,
 * docs/03-ARCHITECTURE.md § 5). Called by both `CertificateRenderProcessor` (one job per
 * certificate) and `CertificateRenderSweepService` (the catch-up sweep, directly — same
 * "sweep calls the service in-process rather than re-enqueueing" shape
 * `AttemptsSweepService` uses for grading).
 *
 * **Idempotency** (this task's own required-and-tested design): (1) a certificate whose
 * `pdf_media_id` is already set is a no-op — never re-rendered, never re-uploaded. (2) the
 * object key is deterministic per certificate id (`certificatePdfObjectKey`), so even two
 * overlapping renders that both pass check (1) before either finishes upload to the SAME
 * MinIO object and upsert the SAME `media_assets` row (`CertificateRenderRepository
 * .upsertRenderedMediaAsset`'s `ON CONFLICT (object_key)`) — no orphan asset, no duplicate
 * link, regardless of how the race lands.
 *
 * **Revoked-before-render is skipped, permanently** (this task's own design ruling): a
 * certificate revoked while `pdf_media_id` is still `NULL` has nothing to download and
 * nothing worth spending a render on — `CertificateRenderRepository
 * .findStaleUnrenderedIds` already excludes it from the sweep, and this check is the
 * direct-enqueue path's own belt-and-braces (a revoke could land between enqueue and this
 * job actually running). A certificate revoked AFTER it was already rendered keeps its
 * PDF — this method never reaches that certificate again once `pdf_media_id` is set,
 * because of idempotency check (1) above.
 */
@Injectable()
export class CertificateRenderService {
  private readonly logger = new Logger(CertificateRenderService.name);

  constructor(
    private readonly repository: CertificateRenderRepository,
    private readonly storage: CertificateStorageService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async render(certificateId: string): Promise<void> {
    const certificate = await this.repository.findRenderable(certificateId);
    if (certificate === undefined) {
      this.logger.warn(`certificate.render skipped — unknown certificateId=${certificateId}`);
      return;
    }

    if (certificate.pdfMediaId !== null) {
      // Idempotent no-op — see this class's own header.
      return;
    }

    if (certificate.revokedAt !== null) {
      this.logger.log(
        `certificate.render skipped — revoked before render, certificateId=${certificateId}`,
      );
      return;
    }

    const template = await this.repository.findTemplateForRender(certificate.templateId);
    if (template === undefined) {
      // `certificates.template_id` is `REFERENCES certificate_templates(id) ON DELETE
      // RESTRICT` — unreachable in practice. Loud, not a silent skip.
      throw new Error(
        `certificate.render: template ${certificate.templateId} missing for certificate ${certificateId}`,
      );
    }
    const layout = certificateLayoutSchema.parse(template.layout);

    const background = await this.loadBackground(template.backgroundMediaId, certificateId);
    const qrPngBytes = await generateCertificateQrPng(certificate.code);

    const pdfBytes = await buildCertificatePdf({
      certificate: {
        id: certificate.id,
        holderName: certificate.holderName,
        titleSnapshot: certificate.titleSnapshot,
        issuerName: certificate.issuerName,
        scorePercent: certificate.scorePercent === null ? null : Number(certificate.scorePercent),
        code: certificate.code,
        issuedAt: certificate.issuedAt,
      },
      layout,
      qrPngBytes,
      background,
    });

    await this.storage.ensureCertificatesBucket();
    const objectKey = certificatePdfObjectKey(certificateId);
    await this.storage.putCertificatePdf(objectKey, pdfBytes);

    const mediaId = await this.repository.upsertRenderedMediaAsset({
      ownerId: certificate.userId,
      objectKey,
      mimeType: CERTIFICATE_PDF_CONTENT_TYPE,
      byteSize: pdfBytes.length,
    });

    await this.repository.linkPdfMedia(certificateId, mediaId);
  }

  /**
   * Best-effort: a template's optional `background_media_id` (`docs/04-DATA-MODEL.md`
   * § 8) that is missing, or whose bytes fail to load, degrades to "render without a
   * background" rather than failing the whole certificate — a missing decoration is not a
   * reason to withhold a student's certificate. Logged loudly either way. Background
   * images live in `S3_BUCKET_MEDIA` (the same bucket `media.process` writes ready assets
   * into), never `S3_BUCKET_CERTIFICATES`.
   */
  private async loadBackground(
    backgroundMediaId: string | null,
    certificateId: string,
  ): Promise<CertificateBackgroundImage | undefined> {
    if (backgroundMediaId === null) {
      return undefined;
    }

    const asset = await this.repository.findMediaAssetForRender(backgroundMediaId);
    if (asset === undefined) {
      this.logger.warn(
        `certificate.render: background media ${backgroundMediaId} not found for certificate ${certificateId} — rendering without it`,
      );
      return undefined;
    }

    try {
      const mediaBucket = this.config.get('S3_BUCKET_MEDIA', { infer: true });
      const bytes = await this.storage.getObject(mediaBucket, asset.objectKey);
      return { bytes, mimeType: asset.mimeType };
    } catch (err) {
      this.logger.warn(
        `certificate.render: failed to load background media ${backgroundMediaId} for certificate ${certificateId} — rendering without it: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return undefined;
    }
  }
}
