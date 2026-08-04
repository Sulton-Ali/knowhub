import { ThrottlerStorageService } from '@nestjs/throttler';
import { ErrorCode, apiErrorEnvelopeSchema } from '@knowhub/contracts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';

import { AuthRateLimitMiddleware } from './auth-rate-limit.middleware';
import { RATE_LIMIT_AUTH } from './rate-limit.constants';

type MockResponse = {
  statusCode?: number;
  body?: unknown;
  headers: Record<string, string | number>;
  setHeader(name: string, value: string | number): void;
  status(code: number): MockResponse;
  json(body: unknown): void;
};

function createMockResponse(): MockResponse {
  const headers: Record<string, string | number> = {};
  const res: MockResponse = {
    headers,
    setHeader(name: string, value: string | number) {
      headers[name.toLowerCase()] = value;
    },
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(body: unknown) {
      res.body = body;
    },
  };
  return res;
}

describe('AuthRateLimitMiddleware', () => {
  it('returns RATE_LIMITED after the sign-in IP bucket is exhausted', async () => {
    const storage = new ThrottlerStorageService();
    const middleware = new AuthRateLimitMiddleware(storage);
    const limit = RATE_LIMIT_AUTH.signInOrForgetPerIp;
    let nextCalls = 0;

    for (let i = 0; i < limit; i++) {
      const req = {
        method: 'POST',
        url: '/auth/sign-in/email',
        ip: '203.0.113.10',
        ips: [] as string[],
        headers: {},
        body: { email: `user${i}@example.com` },
      };
      await middleware.runRequest(
        req as unknown as IncomingMessage,
        createMockResponse() as unknown as ServerResponse,
      );
      nextCalls += 1;
    }

    expect(nextCalls).toBe(limit);

    const res = createMockResponse();
    await middleware.runRequest(
      {
        method: 'POST',
        url: '/auth/sign-in/email',
        ip: '203.0.113.10',
        ips: [] as string[],
        headers: {},
        body: { email: 'blocked@example.com' },
      } as unknown as IncomingMessage,
      res as unknown as ServerResponse,
    );

    expect(res.statusCode).toBe(429);
    expect(res.headers['retry-after']).toBeDefined();
    const parsed = apiErrorEnvelopeSchema.parse(res.body);
    expect(parsed.error.code).toBe(ErrorCode.RATE_LIMITED);
  });
});
