import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { CertificatesModule } from './certificates.module';
import { CertificateRenderService } from './render/certificate-render.service';
import { CertificateRenderProcessor } from './render/certificate-render.processor';
import { CertificateRenderSweepService } from './render/certificate-render-sweep.service';
import { CertificateRenderSweepQueueService } from './render/certificate-render-sweep-queue.service';
import { CertificateRenderSweepProcessor } from './render/certificate-render-sweep.processor';
import { CertificateRenderSweepSchedulerService } from './render/certificate-render-sweep-scheduler.service';
import { CERTIFICATE_RENDER_SWEEP_QUEUE } from './render/certificate-render.constants';

/**
 * BullMQ consumers for `certificate.render` (one job per certificate) and
 * `certificate.render-sweep` (the 15-minute catch-up backstop) — import only from the
 * worker entrypoint, the same `media-worker.module.ts` shape. `CERTIFICATE_RENDER_QUEUE`
 * itself is already registered by `CertificatesModule` (imported below); only the
 * sweep queue needs registering here, since nothing in the API process ever enqueues onto
 * it (`certificate-render.constants.ts`'s own header).
 *
 * `CertificateRenderRepository` is deliberately NOT declared here — it is a provider of
 * `CertificatesModule`, exported and imported transitively below. See that module's own
 * doc comment for why: a provider declared directly on THIS outer module cannot see a
 * token (`DRIZZLE`) that only an inner module `CertificatesModule` imports internally,
 * unless `CertificatesModule` exports it — getting this wrong is what
 * `worker.bootstrap.test.ts` caught (`UnknownDependenciesException` at real boot).
 */
@Module({
  imports: [CertificatesModule, BullModule.registerQueue({ name: CERTIFICATE_RENDER_SWEEP_QUEUE })],
  providers: [
    CertificateRenderService,
    CertificateRenderProcessor,
    CertificateRenderSweepService,
    CertificateRenderSweepQueueService,
    CertificateRenderSweepProcessor,
    CertificateRenderSweepSchedulerService,
  ],
})
export class CertificatesWorkerModule {}
