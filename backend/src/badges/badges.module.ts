import { Module } from '@nestjs/common';

import { DbModule } from '../db/db.module';
import { BadgesAdminController } from './badges-admin.controller';
import { BadgesController } from './badges.controller';
import { BadgesEvaluationService } from './badges-evaluation.service';
import { BadgesRepository } from './badges.repository';
import { BadgesService } from './badges.service';
import { MeBadgesController } from './me-badges.controller';

/**
 * The `badges` sub-domain (docs/04-DATA-MODEL.md § 8): `GET /me/badges`, manual award
 * (`POST /badges/{id}/award`), and `BadgesEvaluationService.evaluateBadgesForUser` — the
 * automatic-rule evaluator a later grading-integration task calls after an attempt is
 * graded. `BadgesEvaluationService` is exported for exactly that; `BadgesRepository` is
 * exported too, matching this repo's `AttemptsRepository`/`LibraryRepository` precedent
 * of exporting the safe repository alongside the service that owns it.
 */
@Module({
  imports: [DbModule],
  controllers: [BadgesController, MeBadgesController, BadgesAdminController],
  providers: [BadgesRepository, BadgesService, BadgesEvaluationService],
  exports: [BadgesRepository, BadgesService, BadgesEvaluationService],
})
export class BadgesModule {}
