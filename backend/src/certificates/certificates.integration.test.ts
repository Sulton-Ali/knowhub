import { randomUUID } from 'node:crypto';
import path from 'node:path';

import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'minio';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  apiErrorEnvelopeSchema,
  certificateSchema,
  ErrorCode,
  meCertificatesResponseSchema,
  verifyCertificateResponseSchema,
} from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { DbModule } from '../db/db.module';
import { seedDatabase } from '../db/seed';
import { certificates } from '../db/schema/certificates.schema';
import {
  audit_log,
  teacher_profiles,
  user_profiles,
  user_roles,
} from '../db/schema/identity.schema';
import { media_assets } from '../db/schema/media.schema';
import { parseS3Endpoint } from '../health/s3-endpoint';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';
import { ApiExceptionFilter } from '../http/api-exception.filter';
import { MEDIA_PROCESS_QUEUE } from '../media/media-process.constants';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { IntegrationConfigModule } from '../testing/integration-config.module';
import { generateCertificateCode } from './certificate-code';
import { CertificateStorageService } from './certificate-storage.service';
import {
  seedPassingCertificateAttempt,
  seedSystemDefaultTemplate,
} from './certificates-test-fixtures';
import { CertificatesService } from './certificates.service';
import { CERTIFICATE_RENDER_QUEUE } from './render/certificate-render.constants';
import { CertificateRenderRepository } from './render/certificate-render.repository';
import { CertificateRenderService } from './render/certificate-render.service';

/**
 * `POST /certificates`, `POST /certificates/{id}/revoke`, `GET /certificates/verify/{code}`,
 * `GET /certificates/{id}/download` and `GET /me/certificates` end to end (Phase 6 T6,
 * `docs/05-API.md` § Certificates). `CertificatesService#issueForAttempt` — no HTTP
 * endpoint yet, wired to grading in a later task — is exercised by calling the injected
 * service directly, the same shape a future grading integration test will use.
 */
describe('Certificates HTTP (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let auth: KnowHubAuth;
  let dbClient: DbClient;
  let certificatesService: CertificatesService;
  let certificateRenderService: CertificateRenderService;
  let userCounter = 0;

  let teacherAToken: string;
  let teacherAId: string;
  let teacherBToken: string;
  let studentToken: string;
  let studentId: string;
  let moderatorToken: string;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    Object.assign(process.env, validEnvFixture, infra.env);

    const migrationClient = createDbClient(process.env['DATABASE_URL']!);
    await migrate(migrationClient.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await seedDatabase(migrationClient);
    await closeDbClient(migrationClient);

    // `certificates.service.ts#download` deliberately does NOT provision this bucket —
    // that is the render worker's job (`CertificateStorageService#ensureCertificatesBucket`,
    // T8), called once per render, not on every download read. Tests still create it
    // directly here too, the same way `media.integration.test.ts` creates its own bucket,
    // so a test that inserts a `media_assets` row without going through a real render
    // (none do any more, but keeping this is cheap belt-and-braces) is not left stranded.
    const { endPoint, port, useSSL } = parseS3Endpoint(process.env['S3_ENDPOINT']!);
    const minio = new Client({
      endPoint,
      port,
      useSSL,
      accessKey: process.env['S3_ACCESS_KEY']!,
      secretKey: process.env['S3_SECRET_KEY']!,
    });
    const certificatesBucket = process.env['S3_BUCKET_CERTIFICATES']!;
    if (!(await minio.bucketExists(certificatesBucket))) {
      await minio.makeBucket(certificatesBucket, process.env['S3_REGION'] ?? 'us-east-1');
    }

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule, DbModule],
      // `CertificateRenderRepository`/`CertificateStorageService`/`CertificateRenderService`
      // are NOT part of `AppModule`'s own graph (they live in `CertificatesWorkerModule`,
      // worker-only) — added here as extra root-level providers so the "download" test
      // below can render a REAL PDF directly, the same "call the service, no live BullMQ
      // worker needed" shape `media-process.integration.test.ts` uses for `media.process`.
      providers: [CertificateRenderRepository, CertificateStorageService, CertificateRenderService],
    })
      .overrideModule(AppConfigModule)
      .useModule(IntegrationConfigModule.register())
      .overrideProvider(getQueueToken(MEDIA_PROCESS_QUEUE))
      .useValue({ add: async () => undefined, getJob: async () => undefined })
      .overrideProvider(getQueueToken(CERTIFICATE_RENDER_QUEUE))
      .useValue({ add: async () => undefined, getJob: async () => undefined })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    app.setGlobalPrefix('v1', { exclude: [...routesOutsideV1Prefix] });
    await app.init();

    auth = moduleRef.get(BETTER_AUTH);
    dbClient = moduleRef.get(DRIZZLE);
    certificatesService = moduleRef.get(CertificatesService);
    certificateRenderService = moduleRef.get(CertificateRenderService);

    async function signUp(name: string, email: string): Promise<{ token: string; id: string }> {
      await auth.api.signUpEmail({
        body: { name, email, password: 'ValidPass123!' } as never,
        headers: new Headers(),
      });
      const signIn = await auth.api.signInEmail({
        body: { email, password: 'ValidPass123!' },
        headers: new Headers(),
      });
      const session = await auth.api.getSession({
        headers: new Headers({ authorization: `Bearer ${signIn.token}` }),
      });
      return { token: signIn.token, id: session!.user!.id };
    }

    async function verifyTeacher(userId: string): Promise<void> {
      await dbClient.db
        .insert(teacher_profiles)
        .values({ userId, status: 'verified' })
        .onConflictDoUpdate({ target: teacher_profiles.userId, set: { status: 'verified' } });
    }

    const teacherA = await signUp('Teacher A', 'certs-teacher-a@example.com');
    await verifyTeacher(teacherA.id);
    teacherAToken = teacherA.token;
    teacherAId = teacherA.id;

    const teacherB = await signUp('Teacher B', 'certs-teacher-b@example.com');
    await verifyTeacher(teacherB.id);
    teacherBToken = teacherB.token;

    const student = await signUp('Certs Student', 'certs-student@example.com');
    studentToken = student.token;
    studentId = student.id;

    const moderator = await signUp('Certs Moderator', 'certs-mod@example.com');
    await dbClient.db.insert(user_roles).values({ userId: moderator.id, role: 'moderator' });
    moderatorToken = moderator.token;
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await infra?.stop();
  });

  function nextSuffix(): string {
    userCounter += 1;
    return `int-${userCounter}`;
  }

  /** A fresh, plain (no role) student — for tests that need a SECOND student beyond the
   * shared `studentId`/`studentToken` fixture set up in `beforeAll`. */
  async function signUpStudent(name: string): Promise<{ token: string; id: string }> {
    const email = `${name}@example.com`;
    await auth.api.signUpEmail({
      body: { name, email, password: 'ValidPass123!' } as never,
      headers: new Headers(),
    });
    const signIn = await auth.api.signInEmail({
      body: { email, password: 'ValidPass123!' },
      headers: new Headers(),
    });
    const session = await auth.api.getSession({
      headers: new Headers({ authorization: `Bearer ${signIn.token}` }),
    });
    return { token: signIn.token, id: session!.user!.id };
  }

  function manualIssue(
    token: string,
    body: Record<string, unknown>,
    idempotencyKey: string | undefined,
  ) {
    const req = request(app.getHttpServer())
      .post('/v1/certificates')
      .set('Authorization', `Bearer ${token}`);
    if (idempotencyKey !== undefined) {
      req.set('Idempotency-Key', idempotencyKey);
    }
    return req.send(body);
  }

  function revoke(token: string, id: string, reason: string) {
    return request(app.getHttpServer())
      .post(`/v1/certificates/${id}/revoke`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason });
  }

  function verify(code: string) {
    return request(app.getHttpServer()).get(`/v1/certificates/verify/${encodeURIComponent(code)}`);
  }

  function download(token: string, id: string) {
    return request(app.getHttpServer())
      .get(`/v1/certificates/${id}/download`)
      .set('Authorization', `Bearer ${token}`)
      .redirects(0);
  }

  async function issueManualCertificate(overrides: Record<string, unknown> = {}) {
    const templateId = await seedSystemDefaultTemplate(dbClient);
    const res = await manualIssue(
      teacherAToken,
      {
        userId: studentId,
        title: `Manual cert ${nextSuffix()}`,
        templateId,
        ...overrides,
      },
      randomUUID(),
    );
    expect(res.status).toBe(201);
    return certificateSchema.parse(res.body);
  }

  it('verify returns the pinned 9-field shape for a valid certificate', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const cert = await issueManualCertificate();

    const res = await verify(cert.code);
    expect(res.status).toBe(200);
    const body = verifyCertificateResponseSchema.parse(res.body);
    expect(Object.keys(body).sort()).toEqual(
      [
        'code',
        'valid',
        'holderName',
        'title',
        'issuerName',
        'scorePercent',
        'issuedAt',
        'expiresAt',
        'revokedAt',
      ].sort(),
    );
    expect(body).toMatchObject({
      code: cert.code,
      valid: true,
      holderName: cert.holderName,
      title: cert.title,
      issuerName: cert.issuerName,
      revokedAt: null,
    });
  });

  it('a revoked certificate verifies 200 valid:false with revokedAt set — never 404', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const cert = await issueManualCertificate();
    const revokeRes = await revoke(teacherAToken, cert.id, 'issued in error');
    expect(revokeRes.status).toBe(200);

    const res = await verify(cert.code);
    expect(res.status).toBe(200);
    const body = verifyCertificateResponseSchema.parse(res.body);
    expect(body.valid).toBe(false);
    expect(body.revokedAt).not.toBeNull();
  });

  it('a certificate past expiresAt verifies valid:false with revokedAt:null — owner ruling 2026-08-29', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    // Manual issue now REJECTS a past `expiresAt` at creation time (reviewer MINOR fix —
    // see the `expiresAt` describe block below), so the only way to observe an
    // already-expired certificate is one that expired after issuance, or — as here — a
    // row seeded directly, the same "no endpoint can produce this state on demand"
    // pattern `soft-deleting the issuing teacher` above uses.
    const templateId = await seedSystemDefaultTemplate(dbClient);
    const past = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [row] = await dbClient.db
      .insert(certificates)
      .values({
        code: generateCertificateCode(),
        userId: studentId,
        issuedBy: teacherAId,
        templateId,
        holderName: 'Past Expiry Holder',
        titleSnapshot: 'Past Expiry Title',
        issuerName: 'Past Expiry Issuer',
        expiresAt: past,
      })
      .returning({ code: certificates.code });
    if (!row) {
      throw new Error('certificates insert returned no row');
    }

    const res = await verify(row.code);
    expect(res.status).toBe(200);
    const body = verifyCertificateResponseSchema.parse(res.body);
    expect(body.valid).toBe(false);
    expect(body.revokedAt).toBeNull();
    expect(body.expiresAt).toBe(past.toISOString());
  });

  it('a certificate expiring in the future verifies valid:true', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const future = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const cert = await issueManualCertificate({ expiresAt: future });

    const res = await verify(cert.code);
    expect(res.status).toBe(200);
    const body = verifyCertificateResponseSchema.parse(res.body);
    expect(body.valid).toBe(true);
  });

  it('an unknown code is 404 NOT_FOUND (distinguishable from the revoked case above)', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const res = await verify('ZZZZZZZZZZZZ');
    expect(res.status).toBe(404);
    const body = apiErrorEnvelopeSchema.parse(res.body);
    expect(body.error.code).toBe(ErrorCode.NOT_FOUND);
  });

  it('soft-deleting the issuing teacher does not change the verify response — snapshot columns only', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const cert = await issueManualCertificate();
    const before = await verify(cert.code);
    expect(before.status).toBe(200);

    // The app's soft-delete mechanism for a user account: `user_profiles.status =
    // 'deleted'` (`account_status` enum, `identity.schema.ts`). No account-deletion
    // endpoint exists yet, so this rehearses the mechanism directly, the same way other
    // integration suites reach a state no endpoint can produce on demand (e.g.
    // `attempts-review.integration.test.ts`'s `moveDeadlineIntoThePast`).
    await dbClient.db
      .insert(user_profiles)
      .values({
        userId: teacherAId,
        firstName: 'Teacher',
        lastName: 'A',
        status: 'active',
      })
      .onConflictDoUpdate({ target: user_profiles.userId, set: { status: 'active' } });
    await dbClient.db
      .update(user_profiles)
      .set({ status: 'deleted' })
      .where(eq(user_profiles.userId, teacherAId));

    const after = await verify(cert.code);
    expect(after.status).toBe(200);
    expect(after.body).toEqual(before.body);
  });

  it('folds Crockford confusables (o/O -> 0, l/I -> 1) and is case-insensitive; a code with U is not found', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const cert = await issueManualCertificate();

    const wrongCase = await verify(cert.code.toLowerCase());
    expect(wrongCase.status).toBe(200);

    // Deterministic fold coverage: a random generated code has under 62% odds of even
    // containing a `0` or `1` (30/32 chars don't), so folding is proven against a
    // directly-seeded row with a KNOWN code, not the randomly generated one above.
    const templateId = await seedSystemDefaultTemplate(dbClient);
    const knownCode = 'A0B1C0D1E0F1';
    const [foldRow] = await dbClient.db
      .insert(certificates)
      .values({
        code: knownCode,
        userId: studentId,
        issuedBy: teacherAId,
        templateId,
        holderName: 'Fold Test Holder',
        titleSnapshot: 'Fold Test Title',
        issuerName: 'Fold Test Issuer',
      })
      .returning({ code: certificates.code });
    expect(foldRow?.code).toBe(knownCode);

    const confusableInput = knownCode.replace(/1/g, 'I').replace(/0/g, 'O');
    const folded = await verify(confusableInput);
    expect(folded.status).toBe(200);
    expect(verifyCertificateResponseSchema.parse(folded.body).code).toBe(knownCode);

    const withU = await verify(`${cert.code.slice(0, 11)}U`);
    expect(withU.status).toBe(404);
  });

  it('double revoke is an idempotent 200 no-op — the FIRST reason/timestamp survive a second call', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const cert = await issueManualCertificate();

    const first = await revoke(teacherAToken, cert.id, 'first reason');
    expect(first.status).toBe(200);
    const firstBody = certificateSchema.parse(first.body);

    const second = await revoke(teacherAToken, cert.id, 'second reason — must NOT win');
    expect(second.status).toBe(200);
    const secondBody = certificateSchema.parse(second.body);

    expect(secondBody.revocationReason).toBe(firstBody.revocationReason);
    expect(secondBody.revocationReason).toBe('first reason');
    expect(secondBody.revokedAt).toBe(firstBody.revokedAt);
  });

  it('a non-issuer teacher cannot revoke', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const cert = await issueManualCertificate();

    const res = await revoke(teacherBToken, cert.id, 'not mine to revoke');
    expect(res.status).toBe(403);
    const body = apiErrorEnvelopeSchema.parse(res.body);
    expect(body.error.code).toBe(ErrorCode.NOT_OWNER);
  });

  it('a student (no teacher/moderator role) cannot revoke — ACCESS_DENIED, not NOT_OWNER', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const cert = await issueManualCertificate();

    const res = await revoke(studentToken, cert.id, 'not allowed at all');
    expect(res.status).toBe(403);
    const body = apiErrorEnvelopeSchema.parse(res.body);
    expect(body.error.code).toBe(ErrorCode.ACCESS_DENIED);
  });

  it('a moderator may revoke a certificate issued by someone else', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const cert = await issueManualCertificate();

    const res = await revoke(moderatorToken, cert.id, 'moderator action');
    expect(res.status).toBe(200);
    expect(certificateSchema.parse(res.body).revocationReason).toBe('moderator action');
  });

  it('replaying the Idempotency-Key on manual issue returns the ORIGINAL certificate — one row, not two', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const templateId = await seedSystemDefaultTemplate(dbClient);
    const key = randomUUID();
    const body = { userId: studentId, title: `Replay cert ${nextSuffix()}`, templateId };

    const first = await manualIssue(teacherAToken, body, key);
    expect(first.status).toBe(201);
    const firstCert = certificateSchema.parse(first.body);

    const second = await manualIssue(teacherAToken, body, key);
    expect(second.status).toBe(201);
    const secondCert = certificateSchema.parse(second.body);

    expect(secondCert.id).toBe(firstCert.id);
    expect(secondCert.code).toBe(firstCert.code);

    const rows = await dbClient.db
      .select({ id: certificates.id })
      .from(certificates)
      .where(eq(certificates.code, firstCert.code));
    expect(rows).toHaveLength(1);
  });

  it('replaying the Idempotency-Key with a DIFFERENT body is 409 IDEMPOTENCY_KEY_REUSED — the second student gets no certificate (owner ruling 2026-08-29)', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const templateId = await seedSystemDefaultTemplate(dbClient);
    const key = randomUUID();
    const studentB = await signUpStudent(`certs-student-b-${nextSuffix()}`);

    const first = await manualIssue(
      teacherAToken,
      { userId: studentId, title: `Original cert ${nextSuffix()}`, templateId },
      key,
    );
    expect(first.status).toBe(201);
    const firstCert = certificateSchema.parse(first.body);

    const second = await manualIssue(
      teacherAToken,
      { userId: studentB.id, title: `Different body ${nextSuffix()}`, templateId },
      key,
    );
    expect(second.status).toBe(409);
    const body = apiErrorEnvelopeSchema.parse(second.body);
    expect(body.error.code).toBe(ErrorCode.IDEMPOTENCY_KEY_REUSED);

    const studentBCerts = await dbClient.db
      .select({ id: certificates.id })
      .from(certificates)
      .where(eq(certificates.userId, studentB.id));
    expect(studentBCerts).toHaveLength(0);

    // The original certificate is unaffected by the rejected replay.
    const originalStillThere = await dbClient.db
      .select({ id: certificates.id })
      .from(certificates)
      .where(eq(certificates.id, firstCert.id));
    expect(originalStillThere).toHaveLength(1);
  });

  it('replaying the Idempotency-Key with the SAME body still returns the ORIGINAL certificate — body-hash matches', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const templateId = await seedSystemDefaultTemplate(dbClient);
    const key = randomUUID();
    const body = { userId: studentId, title: `Same body ${nextSuffix()}`, templateId };

    const first = await manualIssue(teacherAToken, body, key);
    expect(first.status).toBe(201);
    const firstCert = certificateSchema.parse(first.body);

    const second = await manualIssue(teacherAToken, body, key);
    expect(second.status).toBe(201);
    expect(certificateSchema.parse(second.body).id).toBe(firstCert.id);
  });

  it('a non-teacher cannot POST /certificates', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const templateId = await seedSystemDefaultTemplate(dbClient);

    const res = await manualIssue(
      studentToken,
      { userId: studentId, title: 'Not allowed', templateId },
      randomUUID(),
    );
    expect(res.status).toBe(403);
    const body = apiErrorEnvelopeSchema.parse(res.body);
    expect(body.error.code).toBe(ErrorCode.TEACHER_NOT_VERIFIED);
  });

  it('rejects an expiresAt in the past with 400 VALIDATION_FAILED/MUST_BE_FUTURE — never issues a pre-expired certificate', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const templateId = await seedSystemDefaultTemplate(dbClient);
    const past = new Date(Date.now() - 60_000).toISOString();

    const res = await manualIssue(
      teacherAToken,
      { userId: studentId, title: 'Pre-expired', templateId, expiresAt: past },
      randomUUID(),
    );
    expect(res.status).toBe(400);
    const body = apiErrorEnvelopeSchema.parse(res.body);
    expect(body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(body.error.details).toMatchObject({
      fields: [{ path: 'expiresAt', code: 'MUST_BE_FUTURE' }],
    });
  });

  it('rejects expiresAt exactly === now — the boundary is invalid, not just the strict past', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const templateId = await seedSystemDefaultTemplate(dbClient);
    const now = new Date('2026-08-29T12:00:00.000Z');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);

    try {
      const res = await manualIssue(
        teacherAToken,
        { userId: studentId, title: 'Exactly now', templateId, expiresAt: now.toISOString() },
        randomUUID(),
      );
      expect(res.status).toBe(400);
      const body = apiErrorEnvelopeSchema.parse(res.body);
      expect(body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
      expect(body.error.details).toMatchObject({
        fields: [{ path: 'expiresAt', code: 'MUST_BE_FUTURE' }],
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('POST /certificates writes an audit_log row for the issuing teacher', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const cert = await issueManualCertificate();

    // No `targetIdParam` on the create action (the id does not exist as a route param
    // yet) — same precedent as `tags-admin.controller.ts#create`/`category.create`. The
    // created certificate's id is still captured, in `after`, so filter on it directly —
    // the same "unique to this certificate" precision the revoke test below gets for
    // free from `targetId`. `teacherAToken` issues many certificates across this file, so
    // filtering on actor + action alone (with no cap) would over-match.
    const rows = await dbClient.db
      .select({
        action: audit_log.action,
        actorId: audit_log.actorId,
        targetType: audit_log.targetType,
        after: audit_log.after,
      })
      .from(audit_log)
      .where(
        and(
          eq(audit_log.action, 'certificate.issue'),
          eq(audit_log.actorId, teacherAId),
          sql`${audit_log.after} ->> 'id' = ${cert.id}`,
        ),
      );

    expect(rows).toHaveLength(1);
    expect(rows[0]?.targetType).toBe('certificate');
    expect((rows[0]?.after as Record<string, unknown> | null)?.['id']).toBe(cert.id);
  });

  it('POST /certificates/{id}/revoke writes an audit_log row targeting the certificate', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const cert = await issueManualCertificate();

    const res = await revoke(teacherAToken, cert.id, 'audited revoke');
    expect(res.status).toBe(200);

    const rows = await dbClient.db
      .select({
        action: audit_log.action,
        actorId: audit_log.actorId,
        targetId: audit_log.targetId,
      })
      .from(audit_log)
      .where(and(eq(audit_log.action, 'certificate.revoke'), eq(audit_log.targetId, cert.id)));

    expect(rows).toHaveLength(1);
    expect(rows[0]?.actorId).toBe(teacherAId);
  });

  it('missing Idempotency-Key on manual issue is 400 VALIDATION_FAILED (mirrors upload-intent)', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const templateId = await seedSystemDefaultTemplate(dbClient);
    const res = await manualIssue(
      teacherAToken,
      { userId: studentId, title: 'No key', templateId },
      undefined,
    );
    expect(res.status).toBe(400);
    const body = apiErrorEnvelopeSchema.parse(res.body);
    expect(body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
  });

  it('issueForAttempt is idempotent: two calls for the same attempt produce one row, same code', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const fixture = await seedPassingCertificateAttempt(dbClient, { suffix: nextSuffix() });

    const first = await certificatesService.issueForAttempt(fixture.attemptId);
    const second = await certificatesService.issueForAttempt(fixture.attemptId);

    expect(second.id).toBe(first.id);
    expect(second.code).toBe(first.code);
    expect(first.testId).toBe(fixture.testId);
    expect(first.attemptId).toBe(fixture.attemptId);
    expect(first.scorePercent).toBe(85);

    const rows = await dbClient.db
      .select({ id: certificates.id })
      .from(certificates)
      .where(eq(certificates.attemptId, fixture.attemptId));
    expect(rows).toHaveLength(1);
  });

  it('verification_count increments on each successful verify', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const cert = await issueManualCertificate();

    await verify(cert.code);
    await verify(cert.code);

    const [row] = await dbClient.db
      .select({ verificationCount: certificates.verificationCount })
      .from(certificates)
      .where(eq(certificates.id, cert.id));
    expect(row?.verificationCount).toBe(2);
  });

  describe('download', () => {
    it('a wrong holder gets 404 NOT_FOUND, not 403', async (context) => {
      if (!dockerAvailable) {
        context.skip();
      }
      const cert = await issueManualCertificate();

      const res = await download(teacherBToken, cert.id);
      expect(res.status).toBe(404);
      const body = apiErrorEnvelopeSchema.parse(res.body);
      expect(body.error.code).toBe(ErrorCode.NOT_FOUND);
    });

    it('the holder gets 409 CERTIFICATE_NOT_RENDERED before the PDF exists', async (context) => {
      if (!dockerAvailable) {
        context.skip();
      }
      const cert = await issueManualCertificate();

      const res = await download(studentToken, cert.id);
      expect(res.status).toBe(409);
      const body = apiErrorEnvelopeSchema.parse(res.body);
      expect(body.error.code).toBe(ErrorCode.CERTIFICATE_NOT_RENDERED);
    });

    it('the holder gets a 302 to a signed URL once pdf_media_id is set', async (context) => {
      if (!dockerAvailable) {
        context.skip();
      }
      const cert = await issueManualCertificate();

      const [mediaRow] = await dbClient.db
        .insert(media_assets)
        .values({
          ownerId: teacherAId,
          objectKey: `certificates/${cert.id}.pdf`,
          mimeType: 'application/pdf',
          byteSize: 1024,
          status: 'ready',
        })
        .returning({ id: media_assets.id });
      await dbClient.db
        .update(certificates)
        .set({ pdfMediaId: mediaRow!.id })
        .where(eq(certificates.id, cert.id));

      const res = await download(studentToken, cert.id);
      expect(res.status).toBe(302);
      expect(res.headers['location']).toBeDefined();
      expect(res.headers['location']).toContain(cert.id);
    });

    /**
     * T8 extension of the test above (this task's own instruction: "extend, don't
     * duplicate") — now that `certificate.render` is a real worker, this proves the 302
     * from `GET /certificates/{id}/download` resolves to a URL that ACTUALLY fetches real
     * PDF bytes from MinIO, not just a well-formed redirect header. `CERTIFICATE_RENDER_QUEUE`
     * is stubbed for this whole suite (no live worker process here), so the render is
     * produced by calling `CertificateRenderService.render` directly — same "no live
     * BullMQ worker needed" shape `certificate-render.integration.test.ts` uses.
     */
    it('the 302 target actually serves the rendered PDF bytes end to end', async (context) => {
      if (!dockerAvailable) {
        context.skip();
      }
      const cert = await issueManualCertificate();

      await certificateRenderService.render(cert.id);

      const res = await download(studentToken, cert.id);
      expect(res.status).toBe(302);
      const location = res.headers['location'] as string;
      expect(location).toContain(cert.id);

      const fetched = await fetch(location);
      expect(fetched.status).toBe(200);
      const bytes = Buffer.from(await fetched.arrayBuffer());
      expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    });
  });

  it("GET /me/certificates lists the caller's own certificates", async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const cert = await issueManualCertificate();

    const res = await request(app.getHttpServer())
      .get('/v1/me/certificates')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(res.status).toBe(200);
    const body = meCertificatesResponseSchema.parse(res.body);
    expect(body.data.some((c) => c.id === cert.id)).toBe(true);
  });

  it('GET /me/certificates never returns another user’s certificate — cross-user isolation', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const studentB = await signUpStudent(`certs-isolation-${nextSuffix()}`);
    const cert = await issueManualCertificate({ userId: studentB.id });

    const res = await request(app.getHttpServer())
      .get('/v1/me/certificates')
      .set('Authorization', `Bearer ${studentToken}`);
    expect(res.status).toBe(200);
    const body = meCertificatesResponseSchema.parse(res.body);
    expect(body.data.some((c) => c.id === cert.id)).toBe(false);

    const ownRes = await request(app.getHttpServer())
      .get('/v1/me/certificates')
      .set('Authorization', `Bearer ${studentB.token}`);
    expect(ownRes.status).toBe(200);
    const ownBody = meCertificatesResponseSchema.parse(ownRes.body);
    expect(ownBody.data.some((c) => c.id === cert.id)).toBe(true);
  });
});
