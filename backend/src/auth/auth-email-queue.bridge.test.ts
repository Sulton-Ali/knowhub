import { describe, expect, it, vi } from 'vitest';

import { AuthEmailQueueBridge } from './auth-email-queue.bridge';

describe('AuthEmailQueueBridge', () => {
  it('enqueues verify-email and password-reset templates', async () => {
    const enqueue = vi.fn().mockResolvedValue('job-1');
    const bridge = new AuthEmailQueueBridge({ enqueue } as never);

    await bridge.enqueueVerificationEmail({
      email: 'user@example.com',
      url: 'http://localhost:3000/auth/verify-email?token=abc',
      request: new Request('http://localhost', {
        headers: { 'accept-language': 'en' },
      }),
    });

    await bridge.enqueuePasswordResetEmail({
      email: 'user@example.com',
      url: 'http://localhost:3000/auth/reset-password/xyz',
    });

    expect(enqueue).toHaveBeenCalledTimes(2);
    expect(enqueue.mock.calls[0]?.[0]).toMatchObject({
      template: 'verify-email',
      locale: 'en',
    });
    expect(enqueue.mock.calls[1]?.[0]).toMatchObject({
      template: 'password-reset',
      locale: 'uz',
    });
  });
});
