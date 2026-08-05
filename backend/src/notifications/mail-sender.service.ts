import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer from 'nodemailer';
import { Resend } from 'resend';

import type { Env } from '../config/env.schema';

export type OutboundMail = {
  to: string;
  subject: string;
  html: string;
  text: string;
};

export interface MailTransport {
  send(mail: MailWithFrom): Promise<void>;
}

@Injectable()
export class MailSenderService {
  private readonly from: string;
  private readonly transport: MailTransport;

  constructor(private readonly config: ConfigService<Env, true>) {
    this.from = this.config.get('MAIL_FROM', { infer: true });
    this.transport = this.createTransport();
  }

  async send(mail: OutboundMail): Promise<void> {
    await this.transport.send({
      from: this.from,
      ...mail,
    });
  }

  private createTransport(): MailTransport {
    const driver = this.config.get('MAIL_DRIVER', { infer: true });
    if (driver === 'smtp') {
      return new SmtpMailTransport(this.config);
    }
    return new ResendMailTransport(this.config);
  }
}

type MailWithFrom = OutboundMail & { from: string };

class SmtpMailTransport implements MailTransport {
  private readonly transporter: nodemailer.Transporter;

  constructor(config: ConfigService<Env, true>) {
    this.transporter = nodemailer.createTransport({
      host: config.get('SMTP_HOST', { infer: true }),
      port: config.get('SMTP_PORT', { infer: true }),
      secure: false,
    });
  }

  async send(mail: MailWithFrom): Promise<void> {
    await this.transporter.sendMail({
      from: mail.from,
      to: mail.to,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
    });
  }
}

class ResendMailTransport implements MailTransport {
  private readonly resend: Resend;

  constructor(config: ConfigService<Env, true>) {
    const apiKey = config.get('RESEND_API_KEY', { infer: true });
    if (!apiKey) {
      throw new Error('RESEND_API_KEY is required when MAIL_DRIVER=resend');
    }
    this.resend = new Resend(apiKey);
  }

  async send(mail: MailWithFrom): Promise<void> {
    const result = await this.resend.emails.send({
      from: mail.from,
      to: mail.to,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
    });
    if (result.error) {
      throw new Error(result.error.message);
    }
  }
}
