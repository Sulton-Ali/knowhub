import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { ATTEMPTS_SWEEP_QUEUE } from './attempts-sweep.constants';
import { AttemptsSweepProcessor } from './attempts-sweep.processor';
import { AttemptsSweepSchedulerService } from './attempts-sweep-scheduler.service';
import { AttemptsModule } from './attempts.module';

/** BullMQ consumer for `attempts.sweep` — import only from the worker entrypoint. */
@Module({
  imports: [
    AttemptsModule,
    BullModule.registerQueue({
      name: ATTEMPTS_SWEEP_QUEUE,
    }),
  ],
  providers: [AttemptsSweepProcessor, AttemptsSweepSchedulerService],
})
export class AttemptsWorkerModule {}
