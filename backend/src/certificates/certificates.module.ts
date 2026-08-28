import { Module } from '@nestjs/common';

import { AppConfigModule } from '../config/app-config.module';
import { AuthModule } from '../auth/auth.module';
import { DbModule } from '../db/db.module';
import { CertificateStorageService } from './certificate-storage.service';
import { CertificatesController, MeCertificatesController } from './certificates.controller';
import { CertificatesIdempotencyService } from './certificates-idempotency.service';
import { CertificatesRepository } from './certificates.repository';
import { CertificatesService } from './certificates.service';

/**
 * `RateLimitModule` (`RATE_LIMIT_REDIS`, the throttler guard/decorators) is `@Global()` —
 * not imported here, same as `media.module.ts`, which needs the identical Redis
 * idempotency token and also does not import it.
 */
@Module({
  imports: [AppConfigModule, DbModule, AuthModule],
  controllers: [CertificatesController, MeCertificatesController],
  providers: [
    CertificatesRepository,
    CertificatesIdempotencyService,
    CertificateStorageService,
    CertificatesService,
  ],
  exports: [CertificatesService],
})
export class CertificatesModule {}
