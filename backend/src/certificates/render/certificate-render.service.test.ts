import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';

import type { Env } from '../../config/env.schema';
import type { CertificateStorageService } from '../certificate-storage.service';
import { DEFAULT_SYSTEM_CERTIFICATE_LAYOUT } from './certificate-layout.schema';
import {
  type RenderableCertificateRow,
  CertificateRenderRepository,
} from './certificate-render.repository';
import { CertificateRenderService } from './certificate-render.service';

function baseCertificate(
  overrides: Partial<RenderableCertificateRow> = {},
): RenderableCertificateRow {
  return {
    id: 'cert-1',
    code: 'K7H2M9QX4T3B',
    userId: 'student-1',
    holderName: 'Aziza Karimova',
    titleSnapshot: 'Constitutional Law',
    issuerName: 'Prof. B. Rakhimov',
    scorePercent: '85.00',
    issuedAt: new Date('2026-08-04T10:30:00.000Z'),
    revokedAt: null,
    pdfMediaId: null,
    templateId: 'template-1',
    ...overrides,
  };
}

function makeService() {
  const repository = {
    findRenderable: vi.fn(),
    findTemplateForRender: vi.fn(),
    findMediaAssetForRender: vi.fn(),
    upsertRenderedMediaAsset: vi.fn(),
    linkPdfMedia: vi.fn(),
    findStaleUnrenderedIds: vi.fn(),
  } as unknown as CertificateRenderRepository;

  const storage = {
    ensureCertificatesBucket: vi.fn().mockResolvedValue(undefined),
    putCertificatePdf: vi.fn().mockResolvedValue(undefined),
    getObject: vi.fn(),
    presignedDownloadUrl: vi.fn(),
    bucket: vi.fn(),
  } as unknown as CertificateStorageService;

  const config = {
    get: vi.fn((key: string) => {
      if (key === 'S3_BUCKET_MEDIA') {
        return 'knowhub-media';
      }
      return undefined;
    }),
  } as unknown as ConfigService<Env, true>;

  const service = new CertificateRenderService(repository, storage, config);
  return { service, repository, storage };
}

describe('CertificateRenderService.render', () => {
  it('skips silently when the certificate id is unknown', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.findRenderable).mockResolvedValue(undefined);

    await service.render('ghost');

    expect(repository.findTemplateForRender).not.toHaveBeenCalled();
  });

  it('is a no-op when pdf_media_id is already set — idempotent, no re-upload', async () => {
    const { service, repository, storage } = makeService();
    vi.mocked(repository.findRenderable).mockResolvedValue(
      baseCertificate({ pdfMediaId: 'media-existing' }),
    );

    await service.render('cert-1');

    expect(repository.findTemplateForRender).not.toHaveBeenCalled();
    expect(storage.putCertificatePdf).not.toHaveBeenCalled();
  });

  it('skips a certificate revoked before it was ever rendered', async () => {
    const { service, repository, storage } = makeService();
    vi.mocked(repository.findRenderable).mockResolvedValue(
      baseCertificate({ pdfMediaId: null, revokedAt: new Date('2026-08-05T00:00:00.000Z') }),
    );

    await service.render('cert-1');

    expect(repository.findTemplateForRender).not.toHaveBeenCalled();
    expect(storage.putCertificatePdf).not.toHaveBeenCalled();
  });

  it('renders, uploads with the deterministic object key, and links pdf_media_id', async () => {
    const { service, repository, storage } = makeService();
    vi.mocked(repository.findRenderable).mockResolvedValue(baseCertificate());
    vi.mocked(repository.findTemplateForRender).mockResolvedValue({
      layout: DEFAULT_SYSTEM_CERTIFICATE_LAYOUT,
      backgroundMediaId: null,
    });
    vi.mocked(repository.upsertRenderedMediaAsset).mockResolvedValue('media-new');
    vi.mocked(repository.linkPdfMedia).mockResolvedValue(true);

    await service.render('cert-1');

    expect(storage.ensureCertificatesBucket).toHaveBeenCalled();
    expect(storage.putCertificatePdf).toHaveBeenCalledWith(
      'certificates/cert-1.pdf',
      expect.any(Buffer),
    );
    expect(repository.upsertRenderedMediaAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerId: 'student-1',
        objectKey: 'certificates/cert-1.pdf',
        mimeType: 'application/pdf',
      }),
    );
    expect(repository.linkPdfMedia).toHaveBeenCalledWith('cert-1', 'media-new');
  });

  it('throws loudly when the template row is missing (structurally unreachable via FK)', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.findRenderable).mockResolvedValue(baseCertificate());
    vi.mocked(repository.findTemplateForRender).mockResolvedValue(undefined);

    await expect(service.render('cert-1')).rejects.toThrow(/template template-1 missing/);
  });

  it('throws when the layout jsonb fails validation — never renders a garbage layout', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.findRenderable).mockResolvedValue(baseCertificate());
    vi.mocked(repository.findTemplateForRender).mockResolvedValue({
      layout: {},
      backgroundMediaId: null,
    });

    await expect(service.render('cert-1')).rejects.toThrow();
  });

  it('renders without a background when the background media row is missing', async () => {
    const { service, repository, storage } = makeService();
    vi.mocked(repository.findRenderable).mockResolvedValue(baseCertificate());
    vi.mocked(repository.findTemplateForRender).mockResolvedValue({
      layout: DEFAULT_SYSTEM_CERTIFICATE_LAYOUT,
      backgroundMediaId: 'missing-bg',
    });
    vi.mocked(repository.findMediaAssetForRender).mockResolvedValue(undefined);
    vi.mocked(repository.upsertRenderedMediaAsset).mockResolvedValue('media-new');
    vi.mocked(repository.linkPdfMedia).mockResolvedValue(true);

    await service.render('cert-1');

    expect(storage.getObject).not.toHaveBeenCalled();
    expect(storage.putCertificatePdf).toHaveBeenCalled();
  });

  it('renders without a background when fetching the background bytes fails', async () => {
    const { service, repository, storage } = makeService();
    vi.mocked(repository.findRenderable).mockResolvedValue(baseCertificate());
    vi.mocked(repository.findTemplateForRender).mockResolvedValue({
      layout: DEFAULT_SYSTEM_CERTIFICATE_LAYOUT,
      backgroundMediaId: 'bg-1',
    });
    vi.mocked(repository.findMediaAssetForRender).mockResolvedValue({
      objectKey: 'objects/variants/bg-1/lg.webp',
      mimeType: 'image/webp',
    });
    vi.mocked(storage.getObject).mockRejectedValue(new Error('minio down'));
    vi.mocked(repository.upsertRenderedMediaAsset).mockResolvedValue('media-new');
    vi.mocked(repository.linkPdfMedia).mockResolvedValue(true);

    await service.render('cert-1');

    expect(storage.putCertificatePdf).toHaveBeenCalled();
  });

  it('omits scoreLine for a manually issued certificate (scorePercent NULL) — still succeeds', async () => {
    const { service, repository, storage } = makeService();
    vi.mocked(repository.findRenderable).mockResolvedValue(baseCertificate({ scorePercent: null }));
    vi.mocked(repository.findTemplateForRender).mockResolvedValue({
      layout: DEFAULT_SYSTEM_CERTIFICATE_LAYOUT,
      backgroundMediaId: null,
    });
    vi.mocked(repository.upsertRenderedMediaAsset).mockResolvedValue('media-new');
    vi.mocked(repository.linkPdfMedia).mockResolvedValue(true);

    await service.render('cert-1');

    expect(storage.putCertificatePdf).toHaveBeenCalled();
  });
});
