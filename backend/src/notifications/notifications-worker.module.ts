import { Module } from '@nestjs/common';

import { EmailSendProcessor } from './email-send.processor';
import { NotificationsModule } from './notifications.module';

/** Registers BullMQ consumers for email — import only from the worker entrypoint. */
@Module({
  imports: [NotificationsModule],
  providers: [EmailSendProcessor],
})
export class NotificationsWorkerModule {}
