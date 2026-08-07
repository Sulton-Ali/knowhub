import { Module } from '@nestjs/common';

import { DbModule } from '../db/db.module';
import { AttemptsGradingRepository } from './attempts-grading.repository';
import { AttemptsSnapshotWriteRepository } from './attempts-snapshot-write.repository';
import { AttemptsRepository } from './attempts.repository';

/**
 * Shell for the attempt lifecycle module (ADR-007). T3 builds the repository split that
 * makes answer secrecy structural; attempt start, answer capture, resume, submit and
 * grading (the service and controller layer) land in T4-T6.
 *
 * Only `AttemptsRepository` (attempt-safe, structurally cannot return a secret column) is
 * exported. `AttemptsGradingRepository` and `AttemptsSnapshotWriteRepository` both touch
 * secret columns and stay unexported — nothing outside this module has a legitimate
 * reason to inject either, and not exporting is a structural constraint a comment is not
 * (a module importing `AttemptsModule` cannot get either injected, full stop). The future
 * grading service (T6) lives inside this module, so it can still use both as ordinary
 * same-module providers without an export.
 */
@Module({
  imports: [DbModule],
  providers: [AttemptsRepository, AttemptsGradingRepository, AttemptsSnapshotWriteRepository],
  exports: [AttemptsRepository],
})
export class AttemptsModule {}
