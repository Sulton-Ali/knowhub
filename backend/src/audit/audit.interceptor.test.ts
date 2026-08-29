import {
  Controller,
  Get,
  Module,
  Param,
  Req,
  UseInterceptors,
  type INestApplication,
} from '@nestjs/common';
import type { Request } from 'express';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { Public } from '../auth/decorators/public.decorator';
import { BETTER_AUTH } from '../auth/auth.constants';
import { AuthzService } from '../auth/guards/authz.service';
import { KnowHubAuthGuard } from '../auth/guards/knowhub-auth.guard';
import { HttpModule } from '../http/http.module';
import { AuditInterceptor } from './audit.interceptor';
import { AuditService } from './audit.service';
import { Audited } from './decorators/audited.decorator';

const writeFromRequest = vi.fn(async () => undefined);

@Controller('audit-test')
class AuditTestController {
  @Public()
  @UseInterceptors(AuditInterceptor)
  @Audited({ action: 'test.action', targetType: 'user', targetIdParam: 'id' })
  @Get(':id/ping')
  ping(@Param('id') id: string) {
    return { id, ok: true };
  }

  @Public()
  @UseInterceptors(AuditInterceptor)
  @Audited({ action: 'test.action.withBefore', targetType: 'user', targetIdParam: 'id' })
  @Get(':id/ping-with-before')
  pingWithBefore(@Req() req: Request, @Param('id') id: string) {
    req.auditBefore = { roles: ['student'] };
    return { id, roles: ['student', 'teacher'] };
  }

  @Public()
  @UseInterceptors(AuditInterceptor)
  @Audited({ action: 'test.action.withAfterExtra', targetType: 'user', targetIdParam: 'id' })
  @Get(':id/ping-with-after-extra')
  pingWithAfterExtra(@Req() req: Request, @Param('id') id: string) {
    req.auditAfterExtra = { teacherProfileStatus: 'rejected' };
    return { id, roles: ['student'] };
  }
}

@Module({
  imports: [HttpModule],
  controllers: [AuditTestController],
  providers: [
    {
      provide: BETTER_AUTH,
      useValue: { api: { getSession: vi.fn(async () => null) } },
    },
    { provide: AuthzService, useValue: { satisfiesRoleRequirement: vi.fn() } },
    KnowHubAuthGuard,
    { provide: APP_GUARD, useExisting: KnowHubAuthGuard },
    AuditInterceptor,
    { provide: APP_INTERCEPTOR, useExisting: AuditInterceptor },
    {
      provide: AuditService,
      useValue: { writeFromRequest },
    },
  ],
})
class AuditTestModule {}

describe('AuditInterceptor', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AuditTestModule],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    writeFromRequest.mockClear();
  });

  it('writes audit_log via AuditService after an @Audited handler succeeds', async () => {
    const response = await request(app.getHttpServer()).get('/audit-test/user_abc/ping');
    expect(response.status).toBe(200);

    expect(writeFromRequest).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'test.action',
        targetType: 'user',
        targetId: 'user_abc',
        before: null,
        after: { id: 'user_abc', ok: true },
      }),
    );
  });

  it('carries a handler-set req.auditBefore through as the audit row before', async () => {
    const response = await request(app.getHttpServer()).get(
      '/audit-test/user_abc/ping-with-before',
    );
    expect(response.status).toBe(200);

    expect(writeFromRequest).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'test.action.withBefore',
        targetType: 'user',
        targetId: 'user_abc',
        before: { roles: ['student'] },
        after: { id: 'user_abc', roles: ['student', 'teacher'] },
      }),
    );
  });

  it('merges a handler-set req.auditAfterExtra into the audit row after, alongside the response body', async () => {
    const response = await request(app.getHttpServer()).get(
      '/audit-test/user_abc/ping-with-after-extra',
    );
    expect(response.status).toBe(200);

    expect(writeFromRequest).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'test.action.withAfterExtra',
        targetType: 'user',
        targetId: 'user_abc',
        after: { id: 'user_abc', roles: ['student'], teacherProfileStatus: 'rejected' },
      }),
    );
  });
});
