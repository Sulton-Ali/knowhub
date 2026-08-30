import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { AssessmentModule } from '../assessment/assessment.module';
import { BadgesModule } from '../badges/badges.module';
import { CertificatesModule } from '../certificates/certificates.module';
import { DbModule } from '../db/db.module';
import { PathsModule } from '../paths/paths.module';
import { ScoringModule } from '../scoring/scoring.module';
import { AttemptsAnswersController } from './attempts-answers.controller';
import { AttemptsAnswersRepository } from './attempts-answers.repository';
import { AttemptsAnswersService } from './attempts-answers.service';
import { AttemptsGradingReadRepository } from './attempts-grading-read.repository';
import { AttemptsGradingWriteRepository } from './attempts-grading-write.repository';
import { AttemptsGradingRepository } from './attempts-grading.repository';
import { AttemptsGradingService } from './attempts-grading.service';
import { AttemptsMarkingService } from './attempts-marking.service';
import { AttemptsPostGradingService } from './attempts-post-grading.service';
import { AttemptsSubmitService } from './attempts-submit.service';
import { AttemptsReviewReadRepository } from './attempts-review-read.repository';
import { AttemptsResumeController } from './attempts-resume.controller';
import { AttemptsReviewController } from './attempts-review.controller';
import { AttemptsReviewService } from './attempts-review.service';
import { AttemptsResumeService } from './attempts-resume.service';
import { AttemptsShortAnswerMarkingRepository } from './attempts-short-answer-marking.repository';
import { AttemptsSnapshotWriteRepository } from './attempts-snapshot-write.repository';
import { AttemptsStartController } from './attempts-start.controller';
import { AttemptsSubmitController } from './attempts-submit.controller';
import { AttemptsStartRepository } from './attempts-start.repository';
import { AttemptsStartService } from './attempts-start.service';
import { ATTEMPTS_SWEEP_QUEUE } from './attempts-sweep.constants';
import { AttemptsSweepQueueService } from './attempts-sweep-queue.service';
import { AttemptsSweepRepository } from './attempts-sweep.repository';
import { AttemptsSweepService } from './attempts-sweep.service';
import { AttemptsRepository } from './attempts.repository';

/**
 * Shell for the attempt lifecycle module (ADR-007). T3 built the repository split that
 * makes answer secrecy structural; T4 added attempt start; T5 adds answer upsert and
 * resume. Submit and grading land in T6.
 *
 * `AssessmentModule` is imported for `AssessmentAttemptSafeRepository` (the live question
 * bank, safe) and `AssessmentSnapshotSourceRepository` (the live correctness flag and
 * short-answer key, secret — exported narrowly for this module's start service only, see
 * `AssessmentModule`'s own header).
 *
 * Only `AttemptsRepository` (attempt-safe, structurally cannot return a secret column) and
 * the controllers/services built on top of it
 * (`AttemptsStartService`/`AttemptsStartController`,
 * `AttemptsAnswersService`/`AttemptsAnswersController`,
 * `AttemptsResumeService`/`AttemptsResumeController`) are exported/registered as the public
 * surface. `AttemptsGradingRepository`, `AttemptsGradingWriteRepository`,
 * `AttemptsSnapshotWriteRepository`, `AttemptsStartRepository`, `AttemptsAnswersRepository`,
 * `AttemptsMarkingService` and `AttemptsShortAnswerMarkingRepository` stay unexported —
 * nothing outside this module has a legitimate reason to inject any of them, and not
 * exporting is a structural constraint a comment is not.
 *
 * `AttemptsMarkingService` (T6-D) decides ONE question's marks.
 * `AttemptsGradingWriteRepository` (T6-E1) owns the four statements the grading transaction
 * is built from — the attempt row lock, the `attempt_answers` mark update, the
 * `score_percent` + terminal `test_attempts` update, and the `point_events` award.
 * `AttemptsGradingReadRepository` (T6-E2) is the transaction-scoped SAFE counterpart: the
 * frozen paper's shape and the student's recorded answers, on the SAME executor as the row
 * lock, holding no protected column at all. `AttemptsGradingRepository`'s
 * `findCorrectOptionIds` (T6-E2, added beside its pre-existing T6-A methods) is the ONE
 * genuinely secret read the grading loop needs — it lives there, executor-scoped, because
 * that file is already authorised for the frozen answer key (owner ruling, 2026-08-22; see
 * both files' own headers). `AttemptsGradingService` (T6-E2) is the loop that drives all of
 * them — lock, re-check, read both repositories, mark each question, write, total, award on
 * a pass. `AttemptsSubmitService` (T7-A) is `POST /attempts/{id}/submit`'s service half —
 * the submit-precedence table, the response body and the reveal gate — reading through
 * `AttemptsReviewReadRepository` (safe) and `AttemptsGradingRepository`'s review key read
 * (secret, in the file already authorised for it). `AttemptsSubmitController` (T7-B) is
 * registered below — `Idempotency-Key` validation and the rate limit live there, with no
 * key store. `AttemptsReviewService`/`AttemptsReviewController` (T9) are
 * `GET /attempts/{id}/review`: the review-precedence table (404 -> 409 ATTEMPT_NOT_GRADED ->
 * 200) over the SAME `AttemptsReviewReadRepository` and the SAME reveal gate, importing
 * `buildReviewItems`/`shouldReveal`/`explanationsForLocale` from `attempts-submit.service.ts`
 * rather than restating them — docs/05-API.md makes that gate normative for both endpoints.
 * Its status check runs before any answer-key read, enforced by a type only that check
 * constructs (the service's `ReviewableAttempt`). `AttemptsSweepService` (T8-A) is `attempts.sweep`'s SERVICE half — it drives
 * `AttemptsGradingService.gradeAttempt` unchanged, over `AttemptsSweepRepository`'s
 * unlocked due-attempt select and its own locked `abandoned` write.
 * `AttemptsSweepQueueService` (T8-B) registers its one-minute BullMQ scheduler
 * (`docs/04-DATA-MODEL.md` § 7); the `Processor` and `SchedulerService` that consume it
 * live in `AttemptsWorkerModule`, imported only from the worker entrypoint, since a
 * `@Processor` must not run inside the HTTP API process.
 *
 * Registering that queue and exporting `AttemptsSweepService` from THIS API-facing module,
 * instead of isolating both in a worker-only module the way `LibraryLinkcheckModule` does,
 * is a deliberate reviewed decision (T8-B) — a later cleanup pass should NOT "fix" it. An
 * isolated sweep module would still need grading from here, and the export that would make
 * it work is `AttemptsGradingService`, whose `gradeAttempt(attemptId, owner: 'unchecked',
 * trigger)` takes an arbitrary attempt id together with an ownership bypass. What is
 * exported instead is `AttemptsSweepService.sweepOnce()`, which takes NO arguments and can
 * only ever touch the attempts `findDueAttemptIds` selects under the usual row locks — a
 * strictly narrower surface. Duplicating grading's whole provider graph into a second
 * module was the other option considered and was rejected: it would hand-maintain
 * correctness-critical DI wiring in two files that can drift apart.
 *
 * `AttemptsPostGradingService` (T7) is the post-commit half of grading a PASS — badge
 * evaluation, certificate issuance, `scoring.rebuild` — called by both
 * `AttemptsSubmitService` and `AttemptsSweepService` strictly after `gradeAttempt`'s
 * transaction has committed (that class's own header). It needs `BadgesModule`,
 * `CertificatesModule` and `ScoringModule` imported here — not merely already present
 * elsewhere in the app graph — because Nest resolves a provider only against modules a
 * given module explicitly imports, regardless of what a SIBLING module (`AppModule`)
 * already has. Not exported: nothing outside this module has a legitimate reason to
 * inject it.
 *
 * `PathsModule` (P7-T9b) is imported for the SAME reason: `AttemptsPostGradingService`
 * now injects `PathsRepository` directly (not `PathsService` — the completions write is
 * pure data access with no business logic of its own, the same narrow-repository shape
 * `ModerationService` already uses for `LibraryRepository`/`ModerationRepository
 * #transitionPath`). No cycle: `PathsModule`'s own imports (`DbModule`, `AuthModule`,
 * `MediaModule`, `AuditModule`, `ModerationModule` via `forwardRef`) do not reach back to
 * `AttemptsModule` or `PathsModule` itself — `ModerationModule` in turn imports
 * `ContentModule`/`LibraryModule`/`AssessmentModule` (each via its own `forwardRef`) and
 * `NotificationsInboxModule`, none of which import `AttemptsModule` or `PathsModule`
 * either.
 */
@Module({
  imports: [
    DbModule,
    AssessmentModule,
    BadgesModule,
    CertificatesModule,
    PathsModule,
    ScoringModule,
    BullModule.registerQueue({
      name: ATTEMPTS_SWEEP_QUEUE,
    }),
  ],
  controllers: [
    AttemptsStartController,
    AttemptsAnswersController,
    AttemptsResumeController,
    AttemptsSubmitController,
    AttemptsReviewController,
  ],
  providers: [
    AttemptsRepository,
    AttemptsGradingRepository,
    AttemptsGradingReadRepository,
    AttemptsGradingWriteRepository,
    AttemptsGradingService,
    AttemptsReviewReadRepository,
    AttemptsPostGradingService,
    AttemptsSubmitService,
    AttemptsReviewService,
    AttemptsSnapshotWriteRepository,
    AttemptsStartRepository,
    AttemptsStartService,
    AttemptsAnswersRepository,
    AttemptsAnswersService,
    AttemptsResumeService,
    AttemptsShortAnswerMarkingRepository,
    AttemptsMarkingService,
    AttemptsSweepRepository,
    AttemptsSweepService,
    AttemptsSweepQueueService,
  ],
  exports: [AttemptsRepository, AttemptsSweepService, AttemptsSweepQueueService],
})
export class AttemptsModule {}
