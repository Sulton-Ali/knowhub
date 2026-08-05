import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

import { EMAIL_SEND_QUEUE } from './email-send.constants';
import { emailSendJobPayloadSchema, type EmailSendJobPayload } from './email-send.job';
import { EmailRenderService } from './email-render.service';
import { MailSenderService } from './mail-sender.service';

@Processor(EMAIL_SEND_QUEUE)
export class EmailSendProcessor extends WorkerHost {
  private readonly logger = new Logger(EmailSendProcessor.name);

  constructor(
    private readonly emailRenderService: EmailRenderService,
    private readonly mailSenderService: MailSenderService,
  ) {
    super();
  }

  async process(job: Job<EmailSendJobPayload>): Promise<void> {
    const payload = emailSendJobPayloadSchema.parse(job.data);
    const rendered = await this.emailRenderService.render(payload);
    await this.mailSenderService.send({
      to: payload.to,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    });
    this.logger.log(
      `Sent ${payload.template} email (locale=${payload.locale}, jobId=${job.id ?? 'unknown'})`,
    );
  }
}
