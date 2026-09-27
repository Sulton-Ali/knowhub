import path from 'node:path';

import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { ErrorCode, apiErrorEnvelopeSchema } from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient } from '../db/client';
import { IntegrationConfigModule } from '../testing/integration-config.module';
import { auth_user } from '../db/schema/auth.schema';
import { audit_log, user_profiles, user_roles } from '../db/schema/identity.schema';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';
import { ApiExceptionFilter } from '../http/api-exception.filter';
import { EMAIL_SEND_QUEUE } from '../notifications/email-send.constants';
import type { EmailSendJobPayload } from '../notifications/email-send.job';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';

function extractTokenFromVerifyUrl(verifyUrl: string): string {
  const token = new URL(verifyUrl).searchParams.get('token');
  if (!token) {
    throw new Error('verifyUrl missing token query param');
  }
  return token;
}

describe('auth email verification flow (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let auth: KnowHubAuth;
  const enqueued: EmailSendJobPayload[] = [];

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    Object.assign(process.env, validEnvFixture, infra.env);

    const client = createDbClient(process.env['DATABASE_URL']!);
    await migrate(client.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await closeDbClient(client);

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideModule(AppConfigModule)
      .useModule(IntegrationConfigModule.register())
      .overrideProvider(getQueueToken(EMAIL_SEND_QUEUE))
      .useValue({
        add: vi.fn(async (_name: string, data: EmailSendJobPayload) => {
          enqueued.push(data);
          return { id: String(enqueued.length) };
        }),
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    app.setGlobalPrefix('v1', { exclude: [...routesOutsideV1Prefix] });
    await app.init();

    auth = moduleRef.get(BETTER_AUTH);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await infra?.stop();
  });

  it('sign-up enqueues verify mail, verify, then sign-in succeeds', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    enqueued.length = 0;

    const signUp = await auth.api.signUpEmail({
      body: {
        name: 'Test User',
        email: 'verify-flow@example.com',
        password: 'ValidPass123!',
        firstName: 'Test',
        lastName: 'User',
      } as never,
      headers: new Headers({ 'accept-language': 'en' }),
    });

    expect(signUp.user.emailVerified).toBe(false);
    expect(signUp.token).toBeTruthy();

    const unverifiedSignIn = await auth.api.signInEmail({
      body: {
        email: 'verify-flow@example.com',
        password: 'ValidPass123!',
      },
      headers: new Headers(),
    });
    expect(unverifiedSignIn.user.emailVerified).toBe(false);
    expect(unverifiedSignIn.token).toBeTruthy();

    const verifyJob = enqueued.find((job) => job.template === 'verify-email');
    expect(verifyJob?.template).toBe('verify-email');
    if (verifyJob?.template !== 'verify-email') {
      throw new Error('verify-email job missing');
    }

    const token = extractTokenFromVerifyUrl(verifyJob.vars.verifyUrl);
    await auth.api.verifyEmail({
      query: { token },
      headers: new Headers(),
    });

    const signIn = await auth.api.signInEmail({
      body: {
        email: 'verify-flow@example.com',
        password: 'ValidPass123!',
      },
      headers: new Headers(),
    });

    expect(signIn.user.emailVerified).toBe(true);
    expect(signIn.token).toBeTruthy();

    const client = createDbClient(process.env['DATABASE_URL']!);
    const profiles = await client.db
      .select()
      .from(user_profiles)
      .where(eq(user_profiles.userId, signUp.user.id));
    const roles = await client.db
      .select()
      .from(user_roles)
      .where(eq(user_roles.userId, signUp.user.id));
    const roleAudit = await client.db
      .select()
      .from(audit_log)
      .where(and(eq(audit_log.targetId, signUp.user.id), eq(audit_log.action, 'role.granted')));
    await closeDbClient(client);

    expect(profiles).toHaveLength(1);
    expect(profiles[0]?.firstName).toBe('Test');
    expect(roles.some((row) => row.role === 'student')).toBe(true);
    expect(roleAudit).toHaveLength(1);
    expect(roleAudit[0]?.after).toMatchObject({ role: 'student', grantedBy: signUp.user.id });
  });

  // The next three tests go through real HTTP (`request(app.getHttpServer())`), unlike
  // the direct `auth.api.signUpEmail` calls above — each one counts against
  // `POST /auth/sign-up/email`'s rate limit (`RATE_LIMIT_AUTH.signUpPerIp` = 3/hour per
  // IP, `auth-rate-limit.middleware.ts`), including the two that get rejected with 400:
  // the limiter runs ahead of better-auth's handler and counts every POST regardless of
  // outcome. That's exactly 3 — do not add a 4th HTTP sign-up test to this suite, it
  // will hit `429 RATE_LIMITED` instead of the assertion under test.
  it('rejects a malformed dateOfBirth with 400 and creates no auth_user row', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const email = 'bad-dob-format@example.com';
    const response = await request(app.getHttpServer()).post('/auth/sign-up/email').send({
      name: 'Bad Dob',
      email,
      password: 'ValidPass123!',
      firstName: 'Bad',
      lastName: 'Dob',
      dateOfBirth: 'not-a-date',
    });

    expect(response.status).toBe(400);
    const parsed = apiErrorEnvelopeSchema.parse(response.body);
    expect(parsed.error.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(parsed.error.details).toEqual({
      fields: [{ path: 'dateOfBirth', code: 'INVALID_FORMAT' }],
    });

    const client = createDbClient(process.env['DATABASE_URL']!);
    const rows = await client.db.select().from(auth_user).where(eq(auth_user.email, email));
    await closeDbClient(client);
    expect(rows).toHaveLength(0);
  });

  it('rejects a future dateOfBirth with 400 and creates no auth_user row', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const email = 'future-dob@example.com';
    const nextYear = new Date().getUTCFullYear() + 1;
    const response = await request(app.getHttpServer())
      .post('/auth/sign-up/email')
      .send({
        name: 'Future Dob',
        email,
        password: 'ValidPass123!',
        firstName: 'Future',
        lastName: 'Dob',
        dateOfBirth: `${nextYear}-01-01`,
      });

    expect(response.status).toBe(400);
    const parsed = apiErrorEnvelopeSchema.parse(response.body);
    expect(parsed.error.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(parsed.error.details).toEqual({
      fields: [{ path: 'dateOfBirth', code: 'MUST_BE_PAST_DATE' }],
    });

    const client = createDbClient(process.env['DATABASE_URL']!);
    const rows = await client.db.select().from(auth_user).where(eq(auth_user.email, email));
    await closeDbClient(client);
    expect(rows).toHaveLength(0);
  });

  it('accepts a valid past dateOfBirth and stores it on the profile', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const email = 'valid-dob@example.com';
    const response = await request(app.getHttpServer()).post('/auth/sign-up/email').send({
      name: 'Valid Dob',
      email,
      password: 'ValidPass123!',
      firstName: 'Valid',
      lastName: 'Dob',
      dateOfBirth: '2000-01-15',
    });

    expect(response.status).toBe(200);

    const client = createDbClient(process.env['DATABASE_URL']!);
    const users = await client.db.select().from(auth_user).where(eq(auth_user.email, email));
    expect(users).toHaveLength(1);
    const profiles = await client.db
      .select()
      .from(user_profiles)
      .where(eq(user_profiles.userId, users[0]!.id));
    await closeDbClient(client);
    expect(profiles[0]?.dateOfBirth).toBe('2000-01-15');
  });

  it('request-password-reset enqueues password-reset template', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    enqueued.length = 0;

    await auth.api.requestPasswordReset({
      body: {
        email: 'verify-flow@example.com',
        redirectTo: 'http://localhost:4200/reset',
      },
      headers: new Headers(),
    });

    const resetJob = enqueued.find((job) => job.template === 'password-reset');
    expect(resetJob?.template).toBe('password-reset');
  });

  it('blocks unverified users on the verified-only probe route', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    await auth.api.signUpEmail({
      body: {
        name: 'Unverified Probe',
        email: 'unverified-probe@example.com',
        password: 'ValidPass123!',
        firstName: 'Unverified',
        lastName: 'Probe',
      } as never,
      headers: new Headers(),
    });

    const signIn = await auth.api.signInEmail({
      body: {
        email: 'unverified-probe@example.com',
        password: 'ValidPass123!',
      },
      headers: new Headers(),
    });

    expect(signIn.user.emailVerified).toBe(false);
    expect(signIn.token).toBeTruthy();

    const response = await request(app.getHttpServer())
      .get('/v1/users/me/verified-probe')
      .set('Authorization', `Bearer ${signIn.token}`);

    expect(response.status).toBe(403);
    const parsed = apiErrorEnvelopeSchema.parse(response.body);
    expect(parsed.error.code).toBe(ErrorCode.EMAIL_NOT_VERIFIED);
  });
});
