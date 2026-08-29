import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { AppConfigModule } from '../config/app-config.module';
import { AuthModule } from '../auth/auth.module';
import { DbModule } from '../db/db.module';
import { CertificateStorageService } from './certificate-storage.service';
import { CertificatesController, MeCertificatesController } from './certificates.controller';
import { CertificatesIdempotencyService } from './certificates-idempotency.service';
import { CertificatesRepository } from './certificates.repository';
import { CertificatesService } from './certificates.service';
import { CERTIFICATE_RENDER_QUEUE } from './render/certificate-render.constants';
import { CertificateRenderQueueService } from './render/certificate-render-queue.service';
import { CertificateRenderRepository } from './render/certificate-render.repository';

/**
 * `RateLimitModule` (`RATE_LIMIT_REDIS`, the throttler guard/decorators) is `@Global()` —
 * not imported here, same as `media.module.ts`, which needs the identical Redis
 * idempotency token and also does not import it.
 *
 * `CERTIFICATE_RENDER_QUEUE` is registered HERE, not only in `CertificatesWorkerModule` —
 * the same producer-in-the-feature-module split `media.module.ts` uses for
 * `MEDIA_PROCESS_QUEUE`: `CertificateRenderQueueService.enqueueRender` is called from
 * `CertificatesService` (the API process), so the queue token must be resolvable from
 * this module alone.
 *
 * `CertificateRenderRepository` and `CertificateStorageService` are provided AND
 * exported here, not only declared inside `CertificatesWorkerModule` — the exact
 * `MediaModule` exports `MediaRepository`/`MinioStorageAdapter` (DB/storage access) while
 * `MediaWorkerModule` provides only `MediaProcessService`/`MediaProcessProcessor` (pure
 * orchestration) shape. `CertificateRenderRepository` is DB-only (drizzle, no pdf-lib/
 * fontkit/qrcode), so exporting it here does not pull the PDF stack into the API process's
 * module graph — only `CertificateRenderService` (worker-only, in `CertificatesWorkerModule`)
 * touches pdf-lib/fontkit/qrcode. Getting this wrong is not a theoretical risk: an earlier
 * version of this module kept both provider AND export local to `CertificatesWorkerModule`,
 * which compiled fine but threw `UnknownDependenciesException` at real `WorkerAppModule`
 * boot (`worker.bootstrap.test.ts`) — Nest's module encapsulation means a provider declared
 * on the OUTER worker module cannot see a DI token (`DRIZZLE`) that only an INNER imported
 * module (`DbModule`, imported by `CertificatesModule`, not `CertificatesWorkerModule`)
 * provides, unless that inner module's own provider is explicitly exported and imported
 * back out — exactly what this export list now does.
 */
@Module({
  imports: [
    AppConfigModule,
    DbModule,
    AuthModule,
    BullModule.registerQueue({ name: CERTIFICATE_RENDER_QUEUE }),
  ],
  controllers: [CertificatesController, MeCertificatesController],
  providers: [
    CertificatesRepository,
    CertificatesIdempotencyService,
    CertificateStorageService,
    CertificateRenderQueueService,
    CertificateRenderRepository,
    CertificatesService,
  ],
  exports: [CertificatesService, CertificateStorageService, CertificateRenderRepository],
})
export class CertificatesModule {}
