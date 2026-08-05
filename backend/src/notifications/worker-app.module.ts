import { Module } from '@nestjs/common';

import { AppModule } from '../app.module';
import { NotificationsWorkerModule } from './notifications-worker.module';

/** Worker process module graph: shared API modules plus queue consumers. */
@Module({
  imports: [AppModule, NotificationsWorkerModule],
})
export class WorkerAppModule {}
