import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';

import { EMAIL_SEND_JOB_NAME, EMAIL_SEND_QUEUE } from './email-send.constants';
import { EmailQueueService } from './email-queue.service';

describe('EmailQueueService', () => {
  it('enqueues validated payload on email.send', async () => {
    const add = vi.fn().mockResolvedValue({ id: 'job-1' });
    const queue = { add } as unknown as Queue;

    const moduleRef = await Test.createTestingModule({
      providers: [
        EmailQueueService,
        {
          provide: getQueueToken(EMAIL_SEND_QUEUE),
          useValue: queue,
        },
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
      EMAIL_SEND_JOB_NAME,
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
