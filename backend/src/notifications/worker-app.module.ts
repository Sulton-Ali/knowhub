import { Module } from '@nestjs/common';

import { AppModule } from '../app.module';
import { AttemptsWorkerModule } from '../attempts/attempts-worker.module';
import { CertificatesWorkerModule } from '../certificates/certificates-worker.module';
import { LibraryWorkerModule } from '../library/library-worker.module';
import { MediaWorkerModule } from '../media/media-worker.module';
import { ScoringWorkerModule } from '../scoring/scoring-worker.module';
import { SearchWorkerModule } from '../search/search-worker.module';
import { TaxonomyWorkerModule } from '../taxonomy/taxonomy-worker.module';
import { NotificationsWorkerModule } from './notifications-worker.module';

/** Worker process module graph: shared API modules plus queue consumers. */
@Module({
  imports: [
    AppModule,
    NotificationsWorkerModule,
    MediaWorkerModule,
    LibraryWorkerModule,
    SearchWorkerModule,
    TaxonomyWorkerModule,
    AttemptsWorkerModule,
    ScoringWorkerModule,
    CertificatesWorkerModule,
  ],
})
export class WorkerAppModule {}
