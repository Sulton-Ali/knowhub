import { Controller, Get, Module, type INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import {
  ThrottlerModule,
  ThrottlerStorageService,
  SkipThrottle,
  Throttle,
} from '@nestjs/throttler';
import { ErrorCode, apiErrorEnvelopeSchema } from '@knowhub/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ApiExceptionFilter } from '../http/api-exception.filter';
import { HttpModule } from '../http/http.module';
import { KnowHubThrottlerGuard } from './knowhub-throttler.guard';
import { RATE_LIMIT_DEFAULT, RATE_LIMIT_TTL_MS } from './rate-limit.constants';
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
      ],
    }),
  ],
  controllers: [RateLimitTestController],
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
});
