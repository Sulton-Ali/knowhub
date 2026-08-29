import { randomUUID } from 'node:crypto';
import path from 'node:path';

import { Test, type TestingModule } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppConfigModule } from '../../config/app-config.module';
import { validEnvFixture } from '../../config/env.schema';
import { closeDbClient, createDbClient, type DbClient } from '../../db/client';
import { DRIZZLE } from '../../db/db.constants';
import { DbModule } from '../../db/db.module';
import { auth_user } from '../../db/schema/auth.schema';
import { certificate_templates, certificates } from '../../db/schema/certificates.schema';
import { media_assets } from '../../db/schema/media.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../../testing/infra-containers';
import { CertificateStorageService } from '../certificate-storage.service';
import { generateCertificateCode } from '../certificate-code';
import { DEFAULT_SYSTEM_CERTIFICATE_LAYOUT } from './certificate-layout.schema';
import { CertificateRenderRepository } from './certificate-render.repository';
import { CertificateRenderService } from './certificate-render.service';
import { CertificateRenderSweepService } from './certificate-render-sweep.service';

/**
 * `CertificateRenderService`/`CertificateRenderRepository`/`CertificateRenderSweepService`
 * end to end against real Postgres + MinIO (Phase 6 T8 — this task's own Acceptance §1,
 * §3, §4). Same shape as `media/media-process.integration.test.ts`: the SERVICE is called
 * directly rather than driven through a live BullMQ Redis worker — `certificate-render
 * .processor.test.ts` already pins that the processor calls this service with the job's
 * `certificateId`, and `certificate-render-queue.service.test.ts` pins the enqueue shape;
 * what this file proves is the part neither of those mocks can: a real PDF, with a real
 * Cyrillic name, really lands in MinIO and really links back to the row.
 */
describe('CertificateRenderService (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let moduleRef: TestingModule;
  let dbClient: DbClient;
  let renderService: CertificateRenderService;
  let renderRepository: CertificateRenderRepository;
  let sweepService: CertificateRenderSweepService;
  let storageService: CertificateStorageService;
  let certificatesBucket: string;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    Object.assign(process.env, validEnvFixture, infra.env);

    const migrationClient = createDbClient(process.env['DATABASE_URL']!);
    await migrate(migrationClient.db, {
      migrationsFolder: path.join(__dirname, '../../../drizzle'),
    });
    await closeDbClient(migrationClient);

    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, DbModule],
      providers: [
        CertificateRenderRepository,
        CertificateStorageService,
        CertificateRenderService,
        CertificateRenderSweepService,
      ],
    }).compile();

    dbClient = moduleRef.get(DRIZZLE);
    renderService = moduleRef.get(CertificateRenderService);
    renderRepository = moduleRef.get(CertificateRenderRepository);
    sweepService = moduleRef.get(CertificateRenderSweepService);
    storageService = moduleRef.get(CertificateStorageService);

    certificatesBucket = storageService.bucket();
  }, 180_000);

  afterAll(async () => {
    await moduleRef?.close();
    await infra?.stop();
  });

  async function createUser(name: string): Promise<string> {
    const id = randomUUID();
    await dbClient.db.insert(auth_user).values({ id, name, email: `${id}@example.com` });
    return id;
  }

  async function createTemplate(): Promise<string> {
    const [row] = await dbClient.db
      .insert(certificate_templates)
      .values({
        name: 'Render test template',
        layout: DEFAULT_SYSTEM_CERTIFICATE_LAYOUT,
        isSystem: false,
      })
      .returning({ id: certificate_templates.id });
    return row!.id;
  }

  async function createCertificate(input: {
    holderId: string;
    issuerId: string;
    templateId: string;
    holderName: string;
    scorePercent?: string | null;
    revokedAt?: Date | null;
    issuedAt?: Date;
  }): Promise<string> {
    const [row] = await dbClient.db
      .insert(certificates)
      .values({
        code: generateCertificateCode(),
        userId: input.holderId,
        issuedBy: input.issuerId,
        templateId: input.templateId,
        holderName: input.holderName,
        titleSnapshot: 'Конституционное право — Основы',
        issuerName: 'Проф. Б. Рахимов',
        scorePercent: input.scorePercent ?? '85.00',
        revokedAt: input.revokedAt ?? null,
      })
      .returning({ id: certificates.id, code: certificates.code });
    if (input.issuedAt !== undefined) {
      await dbClient.db
        .update(certificates)
        .set({ issuedAt: input.issuedAt })
        .where(eq(certificates.id, row!.id));
    }
    return row!.id;
  }

  it('renders a real PDF with a Cyrillic holder name, uploads to MinIO, and links pdf_media_id', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const holderId = await createUser('Test Holder');
    const issuerId = await createUser('Test Issuer');
    const templateId = await createTemplate();
    const certificateId = await createCertificate({
      holderId,
      issuerId,
      templateId,
      holderName: 'Азиза Каримова',
    });

    await renderService.render(certificateId);

    const [certRow] = await dbClient.db
      .select()
      .from(certificates)
      .where(eq(certificates.id, certificateId));
    expect(certRow?.pdfMediaId).not.toBeNull();

    const [mediaRow] = await dbClient.db
      .select()
      .from(media_assets)
      .where(eq(media_assets.id, certRow!.pdfMediaId!));
    expect(mediaRow?.objectKey).toBe(`certificates/${certificateId}.pdf`);
    expect(mediaRow?.mimeType).toBe('application/pdf');
    expect(mediaRow?.status).toBe('ready');
    expect(mediaRow?.ownerId).toBe(holderId);

    // The PDF really is in MinIO, under the deterministic key, and really parses.
    const pdfBytes = await storageService.getObject(certificatesBucket, mediaRow!.objectKey);
    expect(pdfBytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    const reopened = await PDFDocument.load(pdfBytes);
    expect(reopened.getPageCount()).toBe(1);
  });

  it('is idempotent: rendering the same certificate twice yields one media_assets row, same object key, no orphan', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const holderId = await createUser('Idempotency Holder');
    const issuerId = await createUser('Idempotency Issuer');
    const templateId = await createTemplate();
    const certificateId = await createCertificate({
      holderId,
      issuerId,
      templateId,
      holderName: 'Idempotency Holder',
    });

    await renderService.render(certificateId);
    const [firstLink] = await dbClient.db
      .select({ pdfMediaId: certificates.pdfMediaId })
      .from(certificates)
      .where(eq(certificates.id, certificateId));

    await renderService.render(certificateId); // second call — must be a no-op
    const [secondLink] = await dbClient.db
      .select({ pdfMediaId: certificates.pdfMediaId })
      .from(certificates)
      .where(eq(certificates.id, certificateId));

    expect(secondLink?.pdfMediaId).toBe(firstLink?.pdfMediaId);

    const objectKey = `certificates/${certificateId}.pdf`;
    const rows = await dbClient.db
      .select()
      .from(media_assets)
      .where(eq(media_assets.objectKey, objectKey));
    expect(rows).toHaveLength(1);
  });

  it('is idempotent under a re-render forced by resetting pdf_media_id — the deterministic object key upserts one row, not two', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    // Simulates the realistic double-render race this task calls out: a job retry or the
    // catch-up sweep firing again before `pdf_media_id` is visible to it yet. Rather than
    // trying to win an actual timing race, this forces the second call down the SAME path
    // by clearing `pdf_media_id` back to NULL after the first render — `render()` then
    // repeats its full upload+upsert, and the assertion is that the deterministic object
    // key still collapses it to one row (see this file's mutation note in the task report).
    const holderId = await createUser('Forced Rerender Holder');
    const issuerId = await createUser('Forced Rerender Issuer');
    const templateId = await createTemplate();
    const certificateId = await createCertificate({
      holderId,
      issuerId,
      templateId,
      holderName: 'Forced Rerender Holder',
    });

    await renderService.render(certificateId);
    await dbClient.db
      .update(certificates)
      .set({ pdfMediaId: null })
      .where(eq(certificates.id, certificateId));
    await renderService.render(certificateId);

    const objectKey = `certificates/${certificateId}.pdf`;
    const rows = await dbClient.db
      .select()
      .from(media_assets)
      .where(eq(media_assets.objectKey, objectKey));
    expect(rows).toHaveLength(1);
  });

  it('skips a certificate revoked before it was ever rendered — pdf_media_id stays NULL', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const holderId = await createUser('Revoked Holder');
    const issuerId = await createUser('Revoked Issuer');
    const templateId = await createTemplate();
    const certificateId = await createCertificate({
      holderId,
      issuerId,
      templateId,
      holderName: 'Revoked Holder',
      revokedAt: new Date(),
    });

    await renderService.render(certificateId);

    const [row] = await dbClient.db
      .select({ pdfMediaId: certificates.pdfMediaId })
      .from(certificates)
      .where(eq(certificates.id, certificateId));
    expect(row?.pdfMediaId).toBeNull();
  });

  it('catch-up sweep renders a stale unrendered certificate but skips a stale REVOKED one', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const holderId = await createUser('Sweep Holder');
    const issuerId = await createUser('Sweep Issuer');
    const templateId = await createTemplate();
    const oldEnough = new Date(Date.now() - 10 * 60 * 1000); // 10 min ago > 5 min threshold

    const dueCertificateId = await createCertificate({
      holderId,
      issuerId,
      templateId,
      holderName: 'Sweep Holder',
      issuedAt: oldEnough,
    });
    const revokedCertificateId = await createCertificate({
      holderId,
      issuerId,
      templateId,
      holderName: 'Sweep Holder',
      issuedAt: oldEnough,
      revokedAt: new Date(),
    });
    const tooFreshCertificateId = await createCertificate({
      holderId,
      issuerId,
      templateId,
      holderName: 'Sweep Holder',
      // issuedAt defaults to now() — well inside the 5-minute grace window.
    });

    const staleIds = await renderRepository.findStaleUnrenderedIds(5, 50);
    expect(staleIds).toContain(dueCertificateId);
    expect(staleIds).not.toContain(revokedCertificateId);
    expect(staleIds).not.toContain(tooFreshCertificateId);

    const result = await sweepService.sweepOnce();
    expect(result.found).toBeGreaterThanOrEqual(1);

    const [dueRow] = await dbClient.db
      .select({ pdfMediaId: certificates.pdfMediaId })
      .from(certificates)
      .where(eq(certificates.id, dueCertificateId));
    expect(dueRow?.pdfMediaId).not.toBeNull();

    const [revokedRow] = await dbClient.db
      .select({ pdfMediaId: certificates.pdfMediaId })
      .from(certificates)
      .where(eq(certificates.id, revokedCertificateId));
    expect(revokedRow?.pdfMediaId).toBeNull();
  });

  it('storage.ensureCertificatesBucket + putCertificatePdf actually write bytes fetchable by presignedDownloadUrl', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const holderId = await createUser('Download Holder');
    const issuerId = await createUser('Download Issuer');
    const templateId = await createTemplate();
    const certificateId = await createCertificate({
      holderId,
      issuerId,
      templateId,
      holderName: 'Download Holder',
    });

    await renderService.render(certificateId);
    const [row] = await dbClient.db
      .select({ pdfMediaId: certificates.pdfMediaId })
      .from(certificates)
      .where(eq(certificates.id, certificateId));
    const [mediaRow] = await dbClient.db
      .select({ objectKey: media_assets.objectKey })
      .from(media_assets)
      .where(eq(media_assets.id, row!.pdfMediaId!));

    const url = await storageService.presignedDownloadUrl(mediaRow!.objectKey, 300);
    const response = await fetch(url);
    expect(response.status).toBe(200);
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });
});
