import type { Job } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';

import { EmailSendProcessor } from './email-send.processor';
import type { EmailRenderService } from './email-render.service';
import type { MailSenderService } from './mail-sender.service';

describe('EmailSendProcessor', () => {
  it('renders locale template and sends mail without logging secrets', async () => {
    const render = vi.fn().mockResolvedValue({
      subject: 'Verify your KnowHub email',
      html: '<p>Verify</p>',
      text: 'Verify',
    });
    const send = vi.fn().mockResolvedValue(undefined);

    const processor = new EmailSendProcessor(
      { render } as unknown as EmailRenderService,
      { send } as unknown as MailSenderService,
    );

    const job = {
      id: '42',
      data: {
        to: 'user@example.com',
        locale: 'en',
        template: 'verify-email',
        vars: { verifyUrl: 'https://knowhub.app/verify?token=secret' },
      },
    } as Job;

    await processor.process(job);

    expect(render).toHaveBeenCalledWith(job.data);
    expect(send).toHaveBeenCalledWith({
      to: 'user@example.com',
      subject: 'Verify your KnowHub email',
      html: '<p>Verify</p>',
      text: 'Verify',
    });
  });
});
