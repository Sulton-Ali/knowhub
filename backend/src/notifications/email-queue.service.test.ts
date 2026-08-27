import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';

import { EmailQueueService } from './email-queue.service';

/**
 * Every identifier this file pins is written as a LITERAL, never imported from
 * `email-send.constants.ts`: the constants are the thing under test, so importing them
 * would move both sides of an assertion together and pin nothing. Each rename has
 * operational bite a green suite must not hide.
 *
 * - `email.send` — the queue name, NORMATIVE in `docs/03-ARCHITECTURE.md` § 6. A rename
 *   means `@InjectQueue` asks Nest for a token nothing provides in production — the
 *   module fails to compile at boot, not silently at runtime, but the constant is
 *   also referenced across worker registration, so a partial rename leaves the API
 *   enqueueing under one name and the worker listening under another: mail stops going
 *   out with no error visible to the user who triggered it.
 * - `send` — the job name the worker's `@Processor` dispatches on. A rename here means
 *   jobs land in the `email.send` queue but the processor's job-name switch (or BullMQ
 *   named-job routing) never matches them, so verification and reset emails queue up
 *   and never send, with no error surfaced anywhere.
 */
describe('EmailQueueService', () => {
  it('enqueues validated payload under the email.send queue and send job name', async () => {
    const add = vi.fn().mockResolvedValue({ id: 'job-1' });
    const queue = { add } as unknown as Queue;

    const moduleRef = await Test.createTestingModule({
      providers: [
        EmailQueueService,
        // Literal token: if `EMAIL_SEND_QUEUE` is renamed, `@InjectQueue` asks for a
        // token nothing provides and this module fails to compile.
        { provide: getQueueToken('email.send'), useValue: queue },
      ],
    }).compile();

    const service = moduleRef.get(EmailQueueService);
    const jobId = await service.enqueue({
      to: 'user@example.com',
      locale: 'en',
      template: 'verify-email',
      vars: { verifyUrl: 'https://knowhub.app/verify?token=abc' },
    });

    expect(jobId).toBe('job-1');
    expect(add).toHaveBeenCalledWith(
      'send',
      {
        to: 'user@example.com',
        locale: 'en',
        template: 'verify-email',
        vars: { verifyUrl: 'https://knowhub.app/verify?token=abc' },
      },
      expect.objectContaining({ attempts: 5 }),
    );
  });
});
