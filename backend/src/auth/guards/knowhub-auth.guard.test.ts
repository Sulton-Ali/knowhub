import { Controller, Get, Module, Req, type INestApplication } from '@nestjs/common';
import type { Request } from 'express';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ErrorCode, apiErrorEnvelopeSchema } from '@knowhub/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiExceptionFilter } from '../../http/api-exception.filter';
import { HttpModule } from '../../http/http.module';
import { BETTER_AUTH } from '../auth.constants';
import { Auth } from '../decorators/auth.decorator';
import { Public } from '../decorators/public.decorator';
import { VerifiedEmail } from '../decorators/verified-email.decorator';
import { AuthzService } from './authz.service';
import { KnowHubAuthGuard } from './knowhub-auth.guard';

const getSession = vi.fn();

@Controller('auth-guard-test')
class AuthGuardTestController {
  @Public()
  @Get('public')
  publicRoute() {
    return { ok: true };
  }

  @Get('protected')
  protectedRoute() {
    return { ok: true };
  }

  @Auth()
  @Get('whoami')
  whoami(@Req() req: Request) {
    return { userId: req.knowHubUserId };
  }

  @Auth('teacher')
  @Get('teacher')
  teacherRoute() {
    return { ok: true };
  }

  @Auth()
  @VerifiedEmail()
  @Get('verified')
  verifiedRoute() {
    return { ok: true };
  }
}

@Module({
  imports: [HttpModule],
  controllers: [AuthGuardTestController],
  providers: [
    {
      provide: BETTER_AUTH,
      useValue: {
        api: { getSession },
      },
    },
    {
      provide: AuthzService,
      useValue: {
        satisfiesRoleRequirement: vi.fn(async () => false),
      },
    },
    KnowHubAuthGuard,
    { provide: APP_GUARD, useExisting: KnowHubAuthGuard },
  ],
})
class AuthGuardTestModule {}

describe('KnowHubAuthGuard', () => {
  let app: INestApplication;
  let authz: { satisfiesRoleRequirement: ReturnType<typeof vi.fn> };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AuthGuardTestModule],
    }).compile();

    authz = moduleRef.get(AuthzService);
    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    getSession.mockReset();
    authz.satisfiesRoleRequirement.mockReset();
    authz.satisfiesRoleRequirement.mockResolvedValue(false);
  });

  it('allows anonymous access on @Public routes', async () => {
    getSession.mockResolvedValue(null);
    const response = await request(app.getHttpServer()).get('/auth-guard-test/public');
    expect(response.status).toBe(200);
  });

  it('returns UNAUTHENTICATED when a protected route has no session', async () => {
    getSession.mockResolvedValue(null);
    const response = await request(app.getHttpServer()).get('/auth-guard-test/protected');
    expect(response.status).toBe(401);
    const parsed = apiErrorEnvelopeSchema.parse(response.body);
    expect(parsed.error.code).toBe(ErrorCode.UNAUTHENTICATED);
  });

  it('sets knowHubUserId when a session is present', async () => {
    getSession.mockResolvedValue({ user: { id: 'user_session_1' } });

    const response = await request(app.getHttpServer()).get('/auth-guard-test/whoami');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ userId: 'user_session_1' });
  });

  it('returns EMAIL_NOT_VERIFIED for @VerifiedEmail when email is unverified', async () => {
    getSession.mockResolvedValue({ user: { id: 'user_uv', emailVerified: false } });

    const response = await request(app.getHttpServer()).get('/auth-guard-test/verified');
    expect(response.status).toBe(403);
    const parsed = apiErrorEnvelopeSchema.parse(response.body);
    expect(parsed.error.code).toBe(ErrorCode.EMAIL_NOT_VERIFIED);
  });

  it('returns TEACHER_NOT_VERIFIED for @Auth(teacher) without verification', async () => {
    getSession.mockResolvedValue({ user: { id: 'user_t' } });
    authz.satisfiesRoleRequirement.mockResolvedValue(false);

    const response = await request(app.getHttpServer()).get('/auth-guard-test/teacher');
    expect(response.status).toBe(403);
    const parsed = apiErrorEnvelopeSchema.parse(response.body);
    expect(parsed.error.code).toBe(ErrorCode.TEACHER_NOT_VERIFIED);
  });

  it('allows @Auth(teacher) when authz passes', async () => {
    getSession.mockResolvedValue({ user: { id: 'user_t' } });
    authz.satisfiesRoleRequirement.mockResolvedValue(true);

    const response = await request(app.getHttpServer()).get('/auth-guard-test/teacher');
    expect(response.status).toBe(200);
    expect(authz.satisfiesRoleRequirement).toHaveBeenCalledWith('user_t', 'teacher');
  });
});
