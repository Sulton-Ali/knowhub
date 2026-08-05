import { Injectable } from '@nestjs/common';
import type { LocaleCode } from '@knowhub/contracts';

import { EmailQueueService } from '../notifications/email-queue.service';
import { resolveLocaleFromAuthRequest } from './auth-signup-context';

@Injectable()
export class AuthEmailQueueBridge {
  constructor(private readonly emailQueue: EmailQueueService) {}

  async enqueueVerificationEmail(input: {
    email: string;
    url: string;
    request?: Request;
  }): Promise<void> {
    await this.emailQueue.enqueue({
      to: input.email,
      locale: this.resolveLocale(input.request),
      template: 'verify-email',
      vars: { verifyUrl: input.url },
    });
  }

  async enqueuePasswordResetEmail(input: {
    email: string;
    url: string;
    request?: Request;
  }): Promise<void> {
    await this.emailQueue.enqueue({
      to: input.email,
      locale: this.resolveLocale(input.request),
      template: 'password-reset',
      vars: { resetUrl: input.url },
    });
  }

  private resolveLocale(request: Request | undefined): LocaleCode {
    return resolveLocaleFromAuthRequest(request);
  }
}
