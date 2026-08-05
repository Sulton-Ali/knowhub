import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';

import { EMAIL_SEND_JOB_NAME, EMAIL_SEND_QUEUE } from './email-send.constants';
import { emailSendJobPayloadSchema, type EmailSendJobPayload } from './email-send.job';

@Injectable()
export class EmailQueueService {
  constructor(
    @InjectQueue(EMAIL_SEND_QUEUE) private readonly emailSendQueue: Queue<EmailSendJobPayload>,
  ) {}

  async enqueue(payload: EmailSendJobPayload): Promise<string> {
    const data = emailSendJobPayloadSchema.parse(payload);
    const job = await this.emailSendQueue.add(EMAIL_SEND_JOB_NAME, data, {
      removeOnComplete: 1000,
      removeOnFail: 5000,
      attempts: 5,
      backoff: { type: 'exponential', delay: 2000 },
    });
    if (!job.id) {
      throw new Error('email.send job id missing after enqueue');
    }
    return String(job.id);
  }
}
