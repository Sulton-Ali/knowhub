import {
  Controller,
  Get,
  Module,
  Param,
  UseInterceptors,
  type INestApplication,
} from '@nestjs/common';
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
        after: { id: 'user_abc', ok: true },
      }),
    );
  });
});
