import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from '../config/env.schema';
import { AppConfigModule } from '../config/app-config.module';
import { EMAIL_SEND_QUEUE } from './email-send.constants';
import { EmailQueueService } from './email-queue.service';
import { EmailRenderService } from './email-render.service';
import { MailSenderService } from './mail-sender.service';

@Module({
  imports: [
    AppConfigModule,
    BullModule.forRootAsync({
      imports: [AppConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        connection: {
          url: config.get('REDIS_URL', { infer: true }),
          lazyConnect: true,
          maxRetriesPerRequest: null,
        },
      }),
    }),
    BullModule.registerQueue({
      name: EMAIL_SEND_QUEUE,
    }),
  ],
  providers: [EmailQueueService, EmailRenderService, MailSenderService],
  exports: [EmailQueueService, EmailRenderService, MailSenderService, BullModule],
})
export class NotificationsModule {}
