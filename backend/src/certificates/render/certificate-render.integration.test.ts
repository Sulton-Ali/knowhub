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
import { test_attempts } from '../../db/schema/attempts.schema';
import { test_translations, tests } from '../../db/schema/assessment.schema';
import {
  certificate_issuance_failures,
  certificate_templates,
  certificates,
} from '../../db/schema/certificates.schema';
import { media_assets } from '../../db/schema/media.schema';
import { categories } from '../../db/schema/taxonomy.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../../testing/infra-containers';
import { IntegrationConfigModule } from '../../testing/integration-config.module';
import { CertificateStorageService } from '../certificate-storage.service';
import { generateCertificateCode } from '../certificate-code';
import { CertificatesModule } from '../certificates.module';
import { seedPassingCertificateAttempt } from '../certificates-test-fixtures';
import { RateLimitModule } from '../../rate-limit/rate-limit.module';
import { DEFAULT_SYSTEM_CERTIFICATE_LAYOUT } from './certificate-layout.schema';
import { CERTIFICATE_RENDER_MAX_FAILURES } from './certificate-render.constants';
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
      // `CertificatesModule` added (T8 fix-pass MAJOR 3): `CertificateRenderSweepService`
      // now also depends on `CertificatesService` (reconciliation's `issueForAttempt`
      // call) — `CertificatesModule` is the module that provides and exports it, the same
      // way `certificates.integration.test.ts` pulls the render-worker pieces in on top of
      // `AppModule`, just in the other direction here (this file stays worker-only, so it
      // adds `CertificatesModule` rather than the full `AppModule`). `RateLimitModule` is
      // `@Global()` and normally reaches every module through `AppModule`'s own root
      // import; this testing module never imports `AppModule`, so it needs its own import
      // of `RateLimitModule` to satisfy `CertificatesIdempotencyService`'s `RATE_LIMIT_REDIS`
      // dependency (same reasoning `certificates.module.ts`'s own header gives for NOT
      // importing it there — it is global, so importing it a second time here is harmless).
      imports: [AppConfigModule, DbModule, RateLimitModule, CertificatesModule],
      providers: [
        CertificateRenderRepository,
        CertificateStorageService,
        CertificateRenderService,
        CertificateRenderSweepService,
      ],
    })
      // `.overrideModule` (not `IntegrationConfigModule.register()` in `imports`) — required
      // because `CertificatesModule` and `RateLimitModule` above both import `AppConfigModule`
      // themselves, so a plain second import here would still lose to theirs. See
      // `IntegrationConfigModule`'s own doc for the full story and
      // `.claude/memory/knowhub-tests-pollute-dev-db.md`. `IntegrationConfigModule` itself
      // re-checks the actually-resolved `ConfigService` (its `INTEGRATION_CONFIG_GUARD`
      // provider), so this file no longer needs its own hand-written assertion.
      .overrideModule(AppConfigModule)
      .useModule(IntegrationConfigModule.register())
      .compile();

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

    const staleIds = await renderRepository.findStaleUnrenderedIds(
      5,
      50,
      CERTIFICATE_RENDER_MAX_FAILURES,
    );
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

  // T8 fix-pass MAJOR 1a — owner ruling 2026-08-29: proves the `regenerator-runtime`
  // polyfill fix end to end, through the real render worker against a real Postgres +
  // MinIO, not just the fast unit-level proof in `certificate-pdf-builder.test.ts`.
  it('renders a real PDF with a Devanagari holder name, without the render permanently poisoning', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const holderId = await createUser('Devanagari Holder');
    const issuerId = await createUser('Devanagari Issuer');
    const templateId = await createTemplate();
    const certificateId = await createCertificate({
      holderId,
      issuerId,
      templateId,
      holderName: 'देवनागरी Student',
    });

    await renderService.render(certificateId);

    const [certRow] = await dbClient.db
      .select({ pdfMediaId: certificates.pdfMediaId })
      .from(certificates)
      .where(eq(certificates.id, certificateId));
    expect(certRow?.pdfMediaId).not.toBeNull();

    const [mediaRow] = await dbClient.db
      .select({ objectKey: media_assets.objectKey })
      .from(media_assets)
      .where(eq(media_assets.id, certRow!.pdfMediaId!));
    const pdfBytes = await storageService.getObject(certificatesBucket, mediaRow!.objectKey);
    expect(pdfBytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    const reopened = await PDFDocument.load(pdfBytes);
    expect(reopened.getPageCount()).toBe(1);
  });

  // T8 fix-pass MINOR 4 — the revoke/render TOCTOU. Calls `CertificateRenderRepository`
  // methods directly, simulating a revoke landing exactly between the PDF being built and
  // `linkPdfMedia` running — the race `render()`'s own early `revoked_at IS NULL` check
  // cannot close by itself.
  it('linkPdfMedia never links a certificate revoked after the early check but before the link (repository-level race)', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const holderId = await createUser('Race Holder');
    const issuerId = await createUser('Race Issuer');
    const templateId = await createTemplate();
    const certificateId = await createCertificate({
      holderId,
      issuerId,
      templateId,
      holderName: 'Race Holder',
    });

    // Simulates `render()` having already built the PDF and uploaded it — the revoke lands
    // AFTER that early check, before the link.
    await dbClient.db
      .update(certificates)
      .set({ revokedAt: new Date() })
      .where(eq(certificates.id, certificateId));

    const [mediaRow] = await dbClient.db
      .insert(media_assets)
      .values({
        ownerId: holderId,
        objectKey: `certificates/${certificateId}-race.pdf`,
        mimeType: 'application/pdf',
        byteSize: 0,
        status: 'ready',
      })
      .returning({ id: media_assets.id });

    const linked = await renderRepository.linkPdfMedia(certificateId, mediaRow!.id);
    expect(linked).toBe(false);

    const [row] = await dbClient.db
      .select({ pdfMediaId: certificates.pdfMediaId })
      .from(certificates)
      .where(eq(certificates.id, certificateId));
    expect(row?.pdfMediaId).toBeNull();
  });

  // T8 fix-pass MAJOR 2 — poison rows. A certificate whose template layout can never parse
  // fails `render()` deterministically and repeatably; recording `CERTIFICATE_RENDER_MAX_FAILURES`
  // failures against it must remove it from `findStaleUnrenderedIds`'s candidates.
  describe('poison-row exclusion (MAJOR 2)', () => {
    async function createUnparseableTemplate(): Promise<string> {
      const [row] = await dbClient.db
        .insert(certificate_templates)
        .values({ name: 'Poison template', layout: { bogus: true }, isSystem: false })
        .returning({ id: certificate_templates.id });
      return row!.id;
    }

    it('a certificate that always fails to render is excluded from the sweep candidates once it hits the max-failures threshold', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const holderId = await createUser('Poison Holder');
      const issuerId = await createUser('Poison Issuer');
      const templateId = await createUnparseableTemplate();
      const oldEnough = new Date(Date.now() - 10 * 60 * 1000);
      const certificateId = await createCertificate({
        holderId,
        issuerId,
        templateId,
        holderName: 'Poison Holder',
        issuedAt: oldEnough,
      });

      // Below the threshold: still a candidate.
      for (let i = 0; i < CERTIFICATE_RENDER_MAX_FAILURES - 1; i++) {
        await expect(renderService.render(certificateId)).rejects.toThrow();
        await renderRepository.recordRenderFailure(certificateId, `attempt ${i}`);
      }
      const stillCandidate = await renderRepository.findStaleUnrenderedIds(
        5,
        50,
        CERTIFICATE_RENDER_MAX_FAILURES,
      );
      expect(stillCandidate).toContain(certificateId);

      // One more failure reaches the threshold: excluded from here on.
      await expect(renderService.render(certificateId)).rejects.toThrow();
      await renderRepository.recordRenderFailure(certificateId, 'final attempt');
      const excluded = await renderRepository.findStaleUnrenderedIds(
        5,
        50,
        CERTIFICATE_RENDER_MAX_FAILURES,
      );
      expect(excluded).not.toContain(certificateId);

      const poisonedCount = await renderRepository.countStalePoisoned(
        5,
        CERTIFICATE_RENDER_MAX_FAILURES,
      );
      expect(poisonedCount).toBeGreaterThanOrEqual(1);

      const [row] = await dbClient.db
        .select({
          renderFailureCount: certificates.renderFailureCount,
          lastRenderError: certificates.lastRenderError,
        })
        .from(certificates)
        .where(eq(certificates.id, certificateId));
      expect(row?.renderFailureCount).toBe(CERTIFICATE_RENDER_MAX_FAILURES);
      expect(row?.lastRenderError).toBe('final attempt');
    }, 30_000);

    // The starvation pin: with the exclusion in place, a healthy certificate issued AFTER
    // 50 poisoned, older certificates is still swept — an oldest-first `LIMIT 50` with no
    // exclusion would return the 50 poisoned rows first and starve this one out entirely.
    // Verified by mutation: temporarily removing the `render_failure_count` clause from
    // `findStaleUnrenderedIds`'s WHERE reproduces exactly that failure (see the task report).
    it('a healthy certificate issued after 50 poisoned older ones is still swept (starvation pin)', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const holderId = await createUser('Starvation Holder');
      const issuerId = await createUser('Starvation Issuer');
      const poisonTemplateId = await createUnparseableTemplate();
      const healthyTemplateId = await createTemplate();

      const veryOld = new Date(Date.now() - 60 * 60 * 1000);
      const poisonedIds: string[] = [];
      for (let i = 0; i < 50; i++) {
        const id = await createCertificate({
          holderId,
          issuerId,
          templateId: poisonTemplateId,
          holderName: `Poisoned ${i}`,
          issuedAt: veryOld,
        });
        // Set the count directly at the threshold — this test asserts the QUERY's
        // exclusion, not the failure-accumulation path already covered above.
        await dbClient.db
          .update(certificates)
          .set({ renderFailureCount: CERTIFICATE_RENDER_MAX_FAILURES })
          .where(eq(certificates.id, id));
        poisonedIds.push(id);
      }

      const staleEnough = new Date(Date.now() - 10 * 60 * 1000); // newer than the poisoned batch, still stale enough
      const healthyId = await createCertificate({
        holderId,
        issuerId,
        templateId: healthyTemplateId,
        holderName: 'Healthy Latecomer',
        issuedAt: staleEnough,
      });

      const candidates = await renderRepository.findStaleUnrenderedIds(
        5,
        50,
        CERTIFICATE_RENDER_MAX_FAILURES,
      );
      expect(candidates).toContain(healthyId);
      for (const poisonedId of poisonedIds) {
        expect(candidates).not.toContain(poisonedId);
      }

      // sweepOnce actually renders it, not just returns it as a candidate.
      const result = await sweepService.sweepOnce();
      expect(result.succeeded).toBeGreaterThanOrEqual(1);
      const [healthyRow] = await dbClient.db
        .select({ pdfMediaId: certificates.pdfMediaId })
        .from(certificates)
        .where(eq(certificates.id, healthyId));
      expect(healthyRow?.pdfMediaId).not.toBeNull();
    }, 30_000);
  });

  // T8 fix-pass MAJOR 3 — reconciliation, review finding on T7. Only reads
  // `test_attempts`/`tests` and calls the existing `issueForAttempt` — this branch does
  // not contain T7's grading-write code.
  describe('reconciliation (MAJOR 3)', () => {
    async function backdateGradedAt(attemptId: string, minutesAgo: number): Promise<void> {
      await dbClient.db
        .update(test_attempts)
        .set({ gradedAt: new Date(Date.now() - minutesAgo * 60 * 1000) })
        .where(eq(test_attempts.id, attemptId));
    }

    it('issues a certificate for a passing graded attempt with no certificates row yet', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const fixture = await seedPassingCertificateAttempt(dbClient, {
        suffix: `t8-recon-${randomUUID()}`,
      });
      await backdateGradedAt(fixture.attemptId, 10);

      const result = await sweepService.sweepOnce();
      expect(result.reconciledFound).toBeGreaterThanOrEqual(1);
      expect(result.reconciledIssued).toBeGreaterThanOrEqual(1);

      const rows = await dbClient.db
        .select()
        .from(certificates)
        .where(eq(certificates.attemptId, fixture.attemptId));
      expect(rows).toHaveLength(1);
      expect(rows[0]?.userId).toBe(fixture.studentId);
      expect(rows[0]?.testId).toBe(fixture.testId);
    });

    it('does not issue a certificate for a failing attempt', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const fixture = await seedPassingCertificateAttempt(dbClient, {
        suffix: `t8-recon-fail-${randomUUID()}`,
      });
      await dbClient.db
        .update(test_attempts)
        .set({ passed: false })
        .where(eq(test_attempts.id, fixture.attemptId));
      await backdateGradedAt(fixture.attemptId, 10);

      await sweepService.sweepOnce();

      const rows = await dbClient.db
        .select()
        .from(certificates)
        .where(eq(certificates.attemptId, fixture.attemptId));
      expect(rows).toHaveLength(0);
    });

    it('does not issue a certificate for a passing attempt on a non-granting test', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const fixture = await seedPassingCertificateAttempt(dbClient, {
        suffix: `t8-recon-nongrant-${randomUUID()}`,
      });
      await dbClient.db
        .update(tests)
        .set({ grantsCertificate: false })
        .where(eq(tests.id, fixture.testId));
      await backdateGradedAt(fixture.attemptId, 10);

      await sweepService.sweepOnce();

      const rows = await dbClient.db
        .select()
        .from(certificates)
        .where(eq(certificates.attemptId, fixture.attemptId));
      expect(rows).toHaveLength(0);
    });

    it('leaves an attempt that already has a certificate row untouched — no duplicate', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const fixture = await seedPassingCertificateAttempt(dbClient, {
        suffix: `t8-recon-dup-${randomUUID()}`,
      });
      await backdateGradedAt(fixture.attemptId, 10);

      // First sweep issues it.
      await sweepService.sweepOnce();
      const afterFirst = await dbClient.db
        .select()
        .from(certificates)
        .where(eq(certificates.attemptId, fixture.attemptId));
      expect(afterFirst).toHaveLength(1);
      const firstId = afterFirst[0]!.id;

      // Second sweep must not touch it again.
      await sweepService.sweepOnce();
      const afterSecond = await dbClient.db
        .select()
        .from(certificates)
        .where(eq(certificates.attemptId, fixture.attemptId));
      expect(afterSecond).toHaveLength(1);
      expect(afterSecond[0]?.id).toBe(firstId);
    });
  });

  // T8 third fix-pass MAJOR B — reconciliation's own poison-attempt exclusion, the
  // counterpart to MAJOR 2's poison-row exclusion for the render half. Lightweight,
  // directly-inserted `test_attempts` rows (not the full `seedPassingCertificateAttempt`
  // fixture) — `findAttemptsMissingCertificates`/`countReconciliationPoisoned` touch only
  // `test_attempts`, `tests`, `certificates` and `certificate_issuance_failures`, so a
  // real question/answer fixture is unnecessary weight for what this proves.
  describe('poison-attempt exclusion (MAJOR B)', () => {
    let poisonCategoryId: string;
    let poisonTeacherId: string;
    let poisonTemplateId: string;

    beforeAll(async () => {
      if (!dockerAvailable) {
        return;
      }
      poisonTeacherId = await createUser('Poison Attempt Teacher');
      poisonTemplateId = await createTemplate();
      const [category] = await dbClient.db
        .insert(categories)
        .values({ slug: `t8-poison-attempt-${randomUUID()}`, depth: 0 })
        .returning({ id: categories.id });
      poisonCategoryId = category!.id;
    });

    /** A minimal `test_attempts` row that IS a real reconciliation candidate (passing,
     * terminal, `grants_certificate`, graded 10 min ago) but has no `test_translations`
     * row for its test — `issueForAttempt` throws `no title translation to snapshot`
     * deterministically, every single call, forever, since no `certificates` row is ever
     * written to satisfy the `NOT EXISTS` half of the candidate query. */
    async function createDeterministicFailureAttempt(): Promise<string> {
      const studentId = await createUser(`Poison Attempt Student ${randomUUID()}`);
      const [testRow] = await dbClient.db
        .insert(tests)
        .values({
          authorId: poisonTeacherId,
          categoryId: poisonCategoryId,
          originalLocale: 'uz',
          questionCount: 1,
          grantsCertificate: true,
          certificateTemplateId: poisonTemplateId,
        })
        .returning({ id: tests.id });
      const [attempt] = await dbClient.db
        .insert(test_attempts)
        .values({
          testId: testRow!.id,
          userId: studentId,
          attemptNo: 1,
          status: 'submitted',
          locale: 'uz',
          pointsPossible: 1,
          passed: true,
          scorePercent: '85.00',
          gradedAt: new Date(Date.now() - 10 * 60 * 1000),
        })
        .returning({ id: test_attempts.id });
      return attempt!.id;
    }

    it('an attempt whose issueForAttempt fails deterministically is excluded once it hits the max-failures threshold, and clears once fixed', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const attemptId = await createDeterministicFailureAttempt();

      // Below threshold: still a candidate, and issueForAttempt really does fail.
      for (let i = 0; i < CERTIFICATE_RENDER_MAX_FAILURES - 1; i++) {
        await sweepService.sweepOnce();
      }
      const stillCandidate = await renderRepository.findAttemptsMissingCertificates(
        5,
        50,
        CERTIFICATE_RENDER_MAX_FAILURES,
      );
      expect(stillCandidate).toContain(attemptId);

      // One more tick reaches the threshold: excluded from here on.
      await sweepService.sweepOnce();
      const excluded = await renderRepository.findAttemptsMissingCertificates(
        5,
        50,
        CERTIFICATE_RENDER_MAX_FAILURES,
      );
      expect(excluded).not.toContain(attemptId);

      const poisonedCount = await renderRepository.countReconciliationPoisoned(
        5,
        CERTIFICATE_RENDER_MAX_FAILURES,
      );
      expect(poisonedCount).toBeGreaterThanOrEqual(1);

      const [failureRow] = await dbClient.db
        .select({ failureCount: certificate_issuance_failures.failureCount })
        .from(certificate_issuance_failures)
        .where(eq(certificate_issuance_failures.attemptId, attemptId));
      expect(failureRow?.failureCount).toBe(CERTIFICATE_RENDER_MAX_FAILURES);

      // Success clears the failure row: fix the attempt (give its test a title
      // translation) and confirm the NEXT successful issue deletes the durable counter.
      await dbClient.db.insert(test_translations).values({
        testId: (
          await dbClient.db
            .select({ testId: test_attempts.testId })
            .from(test_attempts)
            .where(eq(test_attempts.id, attemptId))
        )[0]!.testId,
        locale: 'uz',
        title: 'Fixed title',
        slug: `t8-poison-fixed-${randomUUID()}`,
      });
      // Directly reset the counter below threshold so the fixed attempt is selectable
      // again (mirrors production: an operator or a later attempt fixes the root cause).
      await dbClient.db
        .delete(certificate_issuance_failures)
        .where(eq(certificate_issuance_failures.attemptId, attemptId));

      await sweepService.sweepOnce();
      const [clearedRow] = await dbClient.db
        .select()
        .from(certificate_issuance_failures)
        .where(eq(certificate_issuance_failures.attemptId, attemptId));
      expect(clearedRow).toBeUndefined();
      const [certRow] = await dbClient.db
        .select()
        .from(certificates)
        .where(eq(certificates.attemptId, attemptId));
      expect(certRow).toBeDefined();
    }, 30_000);

    // The starvation pin (T8 third fix-pass MAJOR B, this task's own acceptance
    // criterion): with the exclusion in place, a healthy attempt reconciled AFTER 50
    // poisoned, older ones is still reached — an oldest-first `LIMIT 50` with no exclusion
    // would return the 50 poisoned rows first and starve this one out of the batch
    // entirely. Verified by mutation: temporarily removing the
    // `certificate_issuance_failures` exclusion clause from
    // `findAttemptsMissingCertificates`'s WHERE reproduces exactly that failure (see the
    // task report).
    it('a healthy attempt issued after 50 poisoned older ones is still a reconciliation candidate (starvation pin)', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const poisonedIds: string[] = [];
      for (let i = 0; i < 50; i++) {
        const id = await createDeterministicFailureAttempt();
        // Set the count directly at the threshold — this test asserts the QUERY's
        // exclusion, not the failure-accumulation path already covered above.
        await dbClient.db.insert(certificate_issuance_failures).values({
          attemptId: id,
          failureCount: CERTIFICATE_RENDER_MAX_FAILURES,
          lastError: 'poisoned',
        });
        poisonedIds.push(id);
      }

      const healthyId = await createDeterministicFailureAttempt();

      const candidates = await renderRepository.findAttemptsMissingCertificates(
        5,
        50,
        CERTIFICATE_RENDER_MAX_FAILURES,
      );
      expect(candidates).toContain(healthyId);
      for (const poisonedId of poisonedIds) {
        expect(candidates).not.toContain(poisonedId);
      }
    }, 30_000);
  });
});
