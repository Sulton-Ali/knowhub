import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';

import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../app.module';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient } from '../db/client';
import { auth_session } from '../db/schema/auth.schema';
import { user_profiles, user_roles } from '../db/schema/identity.schema';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';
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
      .overrideProvider(getQueueToken(EMAIL_SEND_QUEUE))
      .useValue({
        add: vi.fn(async (_name: string, data: EmailSendJobPayload) => {
          enqueued.push(data);
          return { id: String(enqueued.length) };
        }),
      })
      .compile();

    app = moduleRef.createNestApplication();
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
    expect(signUp.token).toBeNull();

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
    await closeDbClient(client);

    expect(profiles).toHaveLength(1);
    expect(profiles[0]?.firstName).toBe('Test');
    expect(roles.some((row) => row.role === 'student')).toBe(true);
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

    const signUp = await auth.api.signUpEmail({
      body: {
        name: 'Unverified Probe',
        email: 'unverified-probe@example.com',
        password: 'ValidPass123!',
        firstName: 'Unverified',
        lastName: 'Probe',
      } as never,
      headers: new Headers(),
    });

    const sessionToken = randomBytes(16).toString('hex');
    const client = createDbClient(process.env['DATABASE_URL']!);
    await client.db.insert(auth_session).values({
      id: randomUUID(),
      userId: signUp.user.id,
      token: sessionToken,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      updatedAt: new Date(),
    });
    await closeDbClient(client);

    const response = await request(app.getHttpServer())
      .get('/v1/users/me/verified-probe')
      .set('Authorization', `Bearer ${sessionToken}`);

    expect(response.status).toBe(403);
    expect(response.body.error?.code).toBe('EMAIL_NOT_VERIFIED');
  });
});
