import path from 'node:path';

import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  adminBadgesResponseSchema,
  apiErrorEnvelopeSchema,
  badgeDefinitionSchema,
  ErrorCode,
} from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { badges } from '../db/schema/badges.schema';
import { teacher_profiles, user_roles } from '../db/schema/identity.schema';
import { point_events } from '../db/schema/scoring.schema';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';
import { ApiExceptionFilter } from '../http/api-exception.filter';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { IntegrationConfigModule } from '../testing/integration-config.module';
import { BadgesRepository } from './badges.repository';

/**
 * `POST`/`PATCH`/`DELETE /admin/badges` (docs/05-API.md § Moderation (admin panel)) over
 * the real HTTP surface. `BadgesService`'s own unit suite (`badges.service.test.ts`)
 * already isolates the pointsReward/translations-required guards and the error-code
 * mapping against a mocked repository; this file proves the HTTP/auth wiring, the DB
 * unique/CHECK constraints for real, and the two Phase 7 carry-forwards that only show up
 * against a live Postgres: the archive-never-delete rule (`BADGE_IN_USE`) and the
 * in-transaction re-read guard (an admin edit is what a SUBSEQUENT award actually sees).
 */
describe('POST/PATCH/DELETE /admin/badges (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let auth: KnowHubAuth;
  let db: DbClient;
  let repository: BadgesRepository;
  let moderatorToken: string;
  let teacherToken: string;
  let teacherId: string;
  let studentAToken: string;
  let studentAId: string;
  let studentBId: string;

  function uniqueSlug(prefix: string): string {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  // Mirrors `encodeCursor` in `../http/cursor-pagination.ts` — used ONLY to seed a
  // starting cursor that isolates one test's slugs from the shared badges table (created
  // by every other test in this file), never to bypass `decodeAdminListCursor` itself.
  function encodeAdminBadgesCursor(payload: { slug: string }): string {
    return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  }

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    Object.assign(process.env, validEnvFixture, infra.env);

    const migrationClient = createDbClient(process.env['DATABASE_URL']!);
    await migrate(migrationClient.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await closeDbClient(migrationClient);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideModule(AppConfigModule)
      .useModule(IntegrationConfigModule.register())
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    app.setGlobalPrefix('v1', { exclude: [...routesOutsideV1Prefix] });
    await app.init();

    auth = moduleRef.get(BETTER_AUTH);
    repository = moduleRef.get(BadgesRepository);
    db = createDbClient(process.env['DATABASE_URL']!);

    async function signUp(email: string, name: string): Promise<[string, string]> {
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
      return [signIn.token, session!.user!.id];
    }

    const [modToken, modId] = await signUp('badges-admin-mod@example.com', 'Badges Admin Mod');
    moderatorToken = modToken;
    await db.db.insert(user_roles).values({ userId: modId, role: 'moderator' });

    [teacherToken, teacherId] = await signUp(
      'badges-admin-teacher@example.com',
      'Badges Admin Teacher',
    );
    await db.db.insert(teacher_profiles).values({ userId: teacherId, status: 'verified' });

    [studentAToken, studentAId] = await signUp('badges-admin-student-a@example.com', 'Student A');
    [, studentBId] = await signUp('badges-admin-student-b@example.com', 'Student B');
  }, 180_000);

  afterAll(async () => {
    if (db) {
      await closeDbClient(db);
    }
    await app?.close();
    await infra?.stop();
  });

  function createBadge(token: string, body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .post('/v1/admin/badges')
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  function patchBadge(id: string, token: string, body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .patch(`/v1/admin/badges/${id}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  function deleteBadge(id: string, token: string) {
    return request(app.getHttpServer())
      .delete(`/v1/admin/badges/${id}`)
      .set('Authorization', `Bearer ${token}`);
  }

  function awardBadge(id: string, token: string, userId: string) {
    return request(app.getHttpServer())
      .post(`/v1/badges/${id}/award`)
      .set('Authorization', `Bearer ${token}`)
      .send({ userId });
  }

  function listBadges(token: string, query: Record<string, string> = {}) {
    return request(app.getHttpServer())
      .get('/v1/admin/badges')
      .query(query)
      .set('Authorization', `Bearer ${token}`);
  }

  it('creates a badge with translations and resolves the response to Accept-Language', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const res = await createBadge(moderatorToken, {
      slug: uniqueSlug('created'),
      kind: 'manual',
      pointsReward: 5,
      translations: {
        en: { name: 'Created Badge', description: 'en desc' },
        ru: { name: 'Созданный значок', description: 'ru desc' },
      },
    }).set('Accept-Language', 'ru');

    expect(res.status).toBe(201);
    const body = badgeDefinitionSchema.parse(res.body);
    expect(body.name).toBe('Созданный значок');
    expect(body.locale).toBe('ru');
    expect(body.translationFallback).toBe(false);
    expect(body.isActive).toBe(true); // default
  });

  it('rejects a slug collision with 409 SLUG_TAKEN', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const slug = uniqueSlug('collide');
    const first = await createBadge(moderatorToken, {
      slug,
      kind: 'manual',
      translations: { en: { name: 'First', description: 'd' } },
    });
    expect(first.status).toBe(201);

    const second = await createBadge(moderatorToken, {
      slug,
      kind: 'manual',
      translations: { en: { name: 'Second', description: 'd' } },
    });
    expect(second.status).toBe(409);
    expect(apiErrorEnvelopeSchema.parse(second.body).error.code).toBe(ErrorCode.SLUG_TAKEN);
  });

  it('rejects a negative pointsReward at the HTTP/contract layer with 400 VALIDATION_FAILED', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const slug = uniqueSlug('negative');
    const res = await createBadge(moderatorToken, {
      slug,
      kind: 'manual',
      pointsReward: -1,
      translations: { en: { name: 'Negative', description: 'd' } },
    });

    expect(res.status).toBe(400);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.VALIDATION_FAILED);

    const rows = await db.db.select().from(badges).where(eq(badges.slug, slug));
    expect(rows).toHaveLength(0);
  });

  it('rejects an empty translations object with VALIDATION_FAILED TRANSLATIONS_REQUIRED (service-boundary guard)', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const res = await createBadge(moderatorToken, {
      slug: uniqueSlug('no-translations'),
      kind: 'manual',
      translations: {},
    });

    expect(res.status).toBe(400);
    const envelope = apiErrorEnvelopeSchema.parse(res.body);
    expect(envelope.error.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(envelope.error.details?.fields).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'TRANSLATIONS_REQUIRED' })]),
    );
  });

  it('a non-moderator cannot create a badge', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const res = await createBadge(studentAToken, {
      slug: uniqueSlug('forbidden'),
      kind: 'manual',
      translations: { en: { name: 'Forbidden', description: 'd' } },
    });
    expect(res.status).toBe(403);
  });

  it('PATCH toggles isActive (activate/deactivate) without touching other fields', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const createRes = await createBadge(moderatorToken, {
      slug: uniqueSlug('toggle'),
      kind: 'manual',
      pointsReward: 7,
      translations: { en: { name: 'Toggle', description: 'd' } },
    });
    expect(createRes.status).toBe(201);
    const id = createRes.body.id as string;

    const deactivate = await patchBadge(id, moderatorToken, { isActive: false });
    expect(deactivate.status).toBe(200);
    const deactivated = badgeDefinitionSchema.parse(deactivate.body);
    expect(deactivated.isActive).toBe(false);
    expect(deactivated.pointsReward).toBe(7); // unchanged

    const reactivate = await patchBadge(id, moderatorToken, { isActive: true });
    expect(reactivate.status).toBe(200);
    expect(badgeDefinitionSchema.parse(reactivate.body).isActive).toBe(true);
  });

  it(
    "an admin's pointsReward edit is what a SUBSEQUENT award actually pays out — the award " +
      'transaction re-reads the current badge row, never a stale snapshot (Phase 6 T5 guard)',
    async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const createRes = await createBadge(moderatorToken, {
        slug: uniqueSlug('reread'),
        kind: 'manual',
        pointsReward: 30,
        translations: { en: { name: 'Reread', description: 'd' } },
      });
      expect(createRes.status).toBe(201);
      const id = createRes.body.id as string;

      const firstAward = await awardBadge(id, teacherToken, studentAId);
      expect(firstAward.status).toBe(200);

      const patchRes = await patchBadge(id, moderatorToken, { pointsReward: 100 });
      expect(patchRes.status).toBe(200);
      expect(badgeDefinitionSchema.parse(patchRes.body).pointsReward).toBe(100);

      const secondAward = await awardBadge(id, teacherToken, studentBId);
      expect(secondAward.status).toBe(200);

      const [studentAPoints] = await db.db
        .select()
        .from(point_events)
        .where(and(eq(point_events.userId, studentAId), eq(point_events.sourceId, id)));
      const [studentBPoints] = await db.db
        .select()
        .from(point_events)
        .where(and(eq(point_events.userId, studentBId), eq(point_events.sourceId, id)));

      expect(studentAPoints?.points).toBe(30); // awarded BEFORE the edit
      expect(studentBPoints?.points).toBe(100); // awarded AFTER the edit — the current row
    },
  );

  it('DELETE returns 409 BADGE_IN_USE once a badge has a holder — archive (isActive:false) instead', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const createRes = await createBadge(moderatorToken, {
      slug: uniqueSlug('in-use'),
      kind: 'manual',
      translations: { en: { name: 'In Use', description: 'd' } },
    });
    expect(createRes.status).toBe(201);
    const id = createRes.body.id as string;

    const deleteBeforeAward = await deleteBadge(id, moderatorToken);
    expect(deleteBeforeAward.status).toBe(204);

    const recreated = await createBadge(moderatorToken, {
      slug: uniqueSlug('in-use-2'),
      kind: 'manual',
      translations: { en: { name: 'In Use 2', description: 'd' } },
    });
    const id2 = recreated.body.id as string;
    const awardRes = await awardBadge(id2, teacherToken, studentAId);
    expect(awardRes.status).toBe(200);

    const deleteAfterAward = await deleteBadge(id2, moderatorToken);
    expect(deleteAfterAward.status).toBe(409);
    expect(apiErrorEnvelopeSchema.parse(deleteAfterAward.body).error.code).toBe(
      ErrorCode.BADGE_IN_USE,
    );

    // The archive path still works on an awarded badge.
    const archive = await patchBadge(id2, moderatorToken, { isActive: false });
    expect(archive.status).toBe(200);
    expect(badgeDefinitionSchema.parse(archive.body).isActive).toBe(false);

    const rows = await db.db.select().from(badges).where(eq(badges.id, id2));
    expect(rows).toHaveLength(1); // never deleted
  });

  it(
    'BadgesRepository.deleteBadge maps the raw ON DELETE RESTRICT violation to BADGE_IN_USE ' +
      '— the check-then-act race window `BadgesService.deleteBadge` cannot close on its own',
    async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      // The test above proves the service's PROACTIVE `countUserBadgesForBadge` check. This
      // one proves the repository's own backstop: call `deleteBadge` directly, bypassing
      // that check entirely, on a badge that already has a `user_badges` holder — exactly
      // what an award landing in the check-then-act gap looks like from the DELETE
      // statement's point of view. Before the fix this raised an uncaught pg 23503 (a bare
      // `Error`, no `.code`), which `ApiExceptionFilter` has nothing to map and surfaces as
      // an undocumented 500 INTERNAL_ERROR instead of the contracted 409 BADGE_IN_USE.
      const created = await createBadge(moderatorToken, {
        slug: uniqueSlug('race'),
        kind: 'manual',
        translations: { en: { name: 'Race', description: 'd' } },
      });
      expect(created.status).toBe(201);
      const id = created.body.id as string;

      const award = await awardBadge(id, teacherToken, studentAId);
      expect(award.status).toBe(200);

      await expect(repository.deleteBadge(id)).rejects.toMatchObject({
        code: ErrorCode.BADGE_IN_USE,
      });

      const rows = await db.db.select().from(badges).where(eq(badges.id, id));
      expect(rows).toHaveLength(1); // never deleted
    },
  );

  it('the DB CHECK constraint rejects a negative points_reward even bypassing the service (Phase 6 review carry-forward)', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    await expect(
      db.db.insert(badges).values({
        slug: uniqueSlug('db-check'),
        kind: 'manual',
        rule: null,
        pointsReward: -5,
      }),
    ).rejects.toThrow();
  });

  describe('GET /admin/badges', () => {
    it('includes an inactive badge — the catalogue listing is not active-only (owner ruling 2026-08-30)', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const slug = uniqueSlug('list-inactive');
      const createRes = await createBadge(moderatorToken, {
        slug,
        kind: 'manual',
        translations: { en: { name: 'List Inactive', description: 'd' } },
      });
      expect(createRes.status).toBe(201);
      const id = createRes.body.id as string;
      const archive = await patchBadge(id, moderatorToken, { isActive: false });
      expect(archive.status).toBe(200);

      // A single moderator-issued high `limit` is enough to see every seeded/created
      // badge on one page — this test only needs the ONE row it just archived to be
      // present, not exhaustive pagination (that is the next test's job).
      const res = await listBadges(moderatorToken, { limit: '200' });
      expect(res.status).toBe(200);
      const page = adminBadgesResponseSchema.parse(res.body);
      const found = page.data.find((row) => row.slug === slug);
      expect(found).toBeDefined();
      expect(found!.isActive).toBe(false);
    });

    it('pages through the full set via nextCursor with no duplicate and no missing slug', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const prefix = uniqueSlug('page');
      const created: string[] = [];
      for (let i = 0; i < 3; i += 1) {
        const slug = `${prefix}-${i}`;
        const res = await createBadge(moderatorToken, {
          slug,
          kind: 'manual',
          translations: { en: { name: slug, description: 'd' } },
        });
        expect(res.status).toBe(201);
        created.push(slug);
      }

      const seenSlugs: string[] = [];
      let cursor: string | undefined;
      // limit: 1 forces the 3 freshly-created badges (plus whatever else this suite has
      // created before it in the same shared badges table) across multiple pages —
      // proving nextCursor actually advances, not just that a single page parses.
      for (let guard = 0; guard < 500; guard += 1) {
        const res = await listBadges(
          moderatorToken,
          cursor !== undefined ? { limit: '1', cursor } : { limit: '1' },
        );
        expect(res.status).toBe(200);
        const page = adminBadgesResponseSchema.parse(res.body);
        expect(page.data.length).toBeLessThanOrEqual(1);
        for (const row of page.data) {
          seenSlugs.push(row.slug);
        }
        if (!page.meta.hasMore) {
          break;
        }
        cursor = page.meta.nextCursor;
      }

      expect(new Set(seenSlugs).size).toBe(seenSlugs.length); // no duplicate across pages
      for (const slug of created) {
        expect(seenSlugs).toContain(slug);
      }
    });

    it(
      'a translation-less row inside the fetched window does not truncate the cursor ' +
        'chain — hasMore/nextCursor derive from the RAW fetch, not the post-filter page ' +
        '(delta review, fixed 2026-08-30)',
      async (context) => {
        if (!dockerAvailable) {
          context.skip();
          return;
        }

        const prefix = uniqueSlug('window-skip');
        const slugs = [0, 1, 2, 3, 4].map((i) => `${prefix}-${i}`);

        // Create badges 0, 1, 3, 4 through the normal API (each gets an `en` translation).
        // Badge 2 is inserted DIRECTLY via Drizzle with NO translation row at all — no
        // write path through the service can produce this (createBadge/patchBadge both
        // require at least one translation), so this is the only way to reproduce a
        // genuine data-integrity gap for the test.
        for (const slug of [slugs[0]!, slugs[1]!, slugs[3]!, slugs[4]!]) {
          const res = await createBadge(moderatorToken, {
            slug,
            kind: 'manual',
            translations: { en: { name: slug, description: 'd' } },
          });
          expect(res.status).toBe(201);
        }
        await db.db.insert(badges).values({ slug: slugs[2]!, kind: 'manual', rule: null });

        // limit=3 fetches limit+1=4 raw rows per page. Ordered by slug, the first page's
        // raw window is [0, 1, 2] (badge 2 has no translation and is skipped from the
        // returned data), and there is a genuine 5th row (badge 4) still unfetched beyond
        // the window — hasMore must stay true and nextCursor must anchor on badge 2 (the
        // last RAW row of the window), not badge 1 (the last MAPPED item), or the chain
        // would re-fetch badge 2 forever instead of advancing to badge 3.
        const firstPage = await listBadges(moderatorToken, {
          limit: '3',
          cursor: encodeAdminBadgesCursor({ slug: prefix }),
        });
        expect(firstPage.status).toBe(200);
        const firstBody = adminBadgesResponseSchema.parse(firstPage.body);
        expect(firstBody.data.map((row) => row.slug)).toEqual([slugs[0]!, slugs[1]!]);
        expect(firstBody.meta.hasMore).toBe(true);
        expect(firstBody.meta.nextCursor).toBeDefined();

        const secondPage = await listBadges(moderatorToken, {
          limit: '3',
          cursor: firstBody.meta.nextCursor!,
        });
        expect(secondPage.status).toBe(200);
        const secondBody = adminBadgesResponseSchema.parse(secondPage.body);
        expect(secondBody.data.map((row) => row.slug)).toEqual([slugs[3]!, slugs[4]!]);
        expect(secondBody.meta.hasMore).toBe(false);
      },
    );

    it('a non-moderator cannot list admin badges', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const res = await listBadges(studentAToken);
      expect(res.status).toBe(403);
    });

    it('a malformed cursor returns 400 VALIDATION_FAILED with INVALID_CURSOR on cursor', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const res = await listBadges(moderatorToken, { cursor: 'not-valid-base64url-json!!!' });
      expect(res.status).toBe(400);
      const envelope = apiErrorEnvelopeSchema.parse(res.body);
      expect(envelope.error.code).toBe(ErrorCode.VALIDATION_FAILED);
      expect(envelope.error.details?.fields).toEqual([{ path: 'cursor', code: 'INVALID_CURSOR' }]);
    });
  });
});
