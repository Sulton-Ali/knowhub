import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Module,
  Param,
  type INestApplication,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import {
  ThrottlerModule,
  ThrottlerStorageService,
  SkipThrottle,
  Throttle,
} from '@nestjs/throttler';
import type { Request } from 'express';
import { ErrorCode, apiErrorEnvelopeSchema } from '@knowhub/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ApiExceptionFilter } from '../http/api-exception.filter';
import { HttpModule } from '../http/http.module';
import { KnowHubThrottlerGuard, routePathForKey } from './knowhub-throttler.guard';
import { RATE_LIMIT_DEFAULT, RATE_LIMIT_TTL_MS } from './rate-limit.constants';
import { resolveIpRateLimitTracker, type RateLimitAwareRequest } from './rate-limit-request';
import { shouldSkipNamedThrottler } from './rate-limit-throttler-skip';

@Controller('rate-limit-test')
class RateLimitTestController {
  @Get('ping')
  ping() {
    return { ok: true };
  }

  @Get('search')
  @SkipThrottle({ default: true })
  @Throttle({ search: { limit: 1, ttl: RATE_LIMIT_TTL_MS.oneMinute } })
  search() {
    return { ok: true };
  }
}

const CERTIFICATE_VERIFY_TEST_LIMIT = 3;

/** Mirrors `certificates.controller.ts#verify` — a public, `:code`-parameterised route on
 * a named, IP-tracked throttler — the exact shape the MAJOR fix targets. */
@Controller('certificates')
class CertificateVerifyLikeController {
  @SkipThrottle({ default: true })
  @Throttle({
    certificateVerify: {
      limit: CERTIFICATE_VERIFY_TEST_LIMIT,
      ttl: RATE_LIMIT_TTL_MS.oneMinute,
      getTracker: (req) => Promise.resolve(resolveIpRateLimitTracker(req as RateLimitAwareRequest)),
    },
  })
  @Get('verify/:code')
  verify(@Param('code') code: string) {
    if (code === 'UNKNOWN-CODE') {
      // The real handler's NOT_FOUND for an unrecognised code — thrown from inside the
      // handler, after the guard has already run and counted the request.
      throw new HttpException(
        { code: ErrorCode.NOT_FOUND, message: 'not found' },
        HttpStatus.NOT_FOUND,
      );
    }
    return { code };
  }
}

@Module({
  imports: [
    HttpModule,
    ThrottlerModule.forRoot({
      setHeaders: false,
      storage: new ThrottlerStorageService(),
      throttlers: [
        {
          name: 'default',
          ttl: RATE_LIMIT_TTL_MS.oneMinute,
          limit: RATE_LIMIT_DEFAULT.anonymousPerMinute,
        },
        {
          name: 'search',
          ttl: RATE_LIMIT_TTL_MS.oneMinute,
          limit: 1,
          skipIf: (context) => shouldSkipNamedThrottler(context, 'search'),
        },
        {
          name: 'certificateVerify',
          ttl: RATE_LIMIT_TTL_MS.oneMinute,
          limit: CERTIFICATE_VERIFY_TEST_LIMIT,
          skipIf: (context) => shouldSkipNamedThrottler(context, 'certificateVerify'),
        },
      ],
    }),
  ],
  controllers: [RateLimitTestController, CertificateVerifyLikeController],
  providers: [KnowHubThrottlerGuard, { provide: APP_GUARD, useExisting: KnowHubThrottlerGuard }],
})
class RateLimitTestModule {}

describe('KnowHubThrottlerGuard', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [RateLimitTestModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.getHttpAdapter().getInstance().set('trust proxy', 1);
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns RATE_LIMITED with Retry-After when the anonymous default limit is exceeded', async () => {
    const server = app.getHttpServer();
    const limit = RATE_LIMIT_DEFAULT.anonymousPerMinute;

    for (let i = 0; i < limit; i++) {
      const ok = await request(server)
        .get('/rate-limit-test/ping')
        .set('X-Forwarded-For', '198.51.100.9');
      expect(ok.status).toBe(200);
    }

    const limited = await request(server)
      .get('/rate-limit-test/ping')
      .set('X-Forwarded-For', '198.51.100.9');

    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
    const parsed = apiErrorEnvelopeSchema.parse(limited.body);
    expect(parsed.error.code).toBe(ErrorCode.RATE_LIMITED);
  });

  it('sets plain Retry-After for a named throttler (not Retry-After-search)', async () => {
    const server = app.getHttpServer();

    const first = await request(server)
      .get('/rate-limit-test/search')
      .set('X-Forwarded-For', '198.51.100.20');
    expect(first.status).toBe(200);

    const limited = await request(server)
      .get('/rate-limit-test/search')
      .set('X-Forwarded-For', '198.51.100.20');

    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
    expect(limited.headers['retry-after-search']).toBeUndefined();
    const parsed = apiErrorEnvelopeSchema.parse(limited.body);
    expect(parsed.error.code).toBe(ErrorCode.RATE_LIMITED);
  });

  it('shares ONE per-IP bucket across DIFFERENT codes on a parameterised route — not per-code buckets (MAJOR fix regression)', async () => {
    const server = app.getHttpServer();
    const ip = '198.51.100.30';

    for (let i = 0; i < CERTIFICATE_VERIFY_TEST_LIMIT; i++) {
      const ok = await request(server)
        .get(`/certificates/verify/CODE-${i}`)
        .set('X-Forwarded-For', ip);
      expect(ok.status).toBe(200);
    }

    // The (limit+1)th request uses yet another, never-before-seen code. If the guard's
    // key ever embedded the raw request path (the pre-fix fallback), this would land in
    // its own fresh bucket and pass — silent, unlimited enumeration.
    const limited = await request(server)
      .get(`/certificates/verify/CODE-${CERTIFICATE_VERIFY_TEST_LIMIT}`)
      .set('X-Forwarded-For', ip);

    expect(limited.status).toBe(429);
    const parsed = apiErrorEnvelopeSchema.parse(limited.body);
    expect(parsed.error.code).toBe(ErrorCode.RATE_LIMITED);
  });

  it('counts a code that 404s toward the same limit as a code that resolves', async () => {
    const server = app.getHttpServer();
    const ip = '198.51.100.31';

    const notFound = await request(server)
      .get('/certificates/verify/UNKNOWN-CODE')
      .set('X-Forwarded-For', ip);
    expect(notFound.status).toBe(404);

    for (let i = 0; i < CERTIFICATE_VERIFY_TEST_LIMIT - 1; i++) {
      const ok = await request(server)
        .get(`/certificates/verify/OTHER-${i}`)
        .set('X-Forwarded-For', ip);
      expect(ok.status).toBe(200);
    }

    // The bucket is now at `CERTIFICATE_VERIFY_TEST_LIMIT` — the 404 above must have
    // counted, or this next request would still be allowed.
    const limited = await request(server)
      .get('/certificates/verify/ONE-MORE')
      .set('X-Forwarded-For', ip);

    expect(limited.status).toBe(429);
    const parsed = apiErrorEnvelopeSchema.parse(limited.body);
    expect(parsed.error.code).toBe(ErrorCode.RATE_LIMITED);
  });
});

describe('routePathForKey (defensive fallback — MAJOR fix)', () => {
  it('uses the Express-registered route pattern when a route has matched', () => {
    const req = {
      route: { path: '/v1/certificates/verify/:code' },
      path: '/v1/certificates/verify/ABC123',
    } as unknown as Request;

    expect(routePathForKey(req)).toBe('/v1/certificates/verify/:code');
  });

  it('never falls back to the raw request path — that would leak a route parameter value into the rate-limit key', () => {
    const req = {
      path: '/v1/certificates/verify/SECRET-STUDENT-CODE',
      url: '/v1/certificates/verify/SECRET-STUDENT-CODE',
    } as unknown as Request;

    const key = routePathForKey(req);
    expect(key).not.toContain('SECRET-STUDENT-CODE');
    expect(key).not.toBe(req.path);
    // Same fixed key for every unmatched route — one shared bucket, not one per value.
    expect(
      routePathForKey({ path: '/v1/certificates/verify/OTHER-CODE' } as unknown as Request),
    ).toBe(key);
  });
});
