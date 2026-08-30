import { Injectable } from '@nestjs/common';

import type { TestAuthoringDetailResponse } from '@knowhub/contracts';

import { AssessmentRepository } from './assessment.repository';
import { mapLatestReview, mapTestItem } from './assessment.service';

/**
 * The moderator-facing read behind `GET /moderation/test/{id}` (Phase 7 T4c) — moved out
 * of `AssessmentService` into its own file (P7-T14) so `scripts/guards.sh`'s
 * answer-secrecy grep stays LIVE over it. `assessment.service.ts` carries a whole-file
 * allow-list entry for its legitimate authoring option-correctness handling
 * (`validateChoiceRules`, question create/patch) — this method used to ride along on
 * that entry despite never touching a secret column itself, which is exactly the kind of
 * silent blind spot that entry exists to avoid growing. `ModerationService` now injects
 * this service directly instead of going through `AssessmentService` for this one read.
 * (Deliberately no answer-secrecy token anywhere in this file, comments included — this
 * file is NOT on `secret_column_allowlist` or `correctness_token_scoped_allowlist`
 * either, so it stays fully live: any future hit here, real or in prose, is meant to fail
 * loudly under `scripts/guards.sh`.)
 *
 * Status-agnostic, no owner check: a moderator, not the test's own teacher, is the
 * caller. Returns the SAME `TestAuthoringDetailResponse` shape the owning teacher's
 * authoring endpoints get — `pool` is a bare `{ questionId, sortOrder, pointsOverride }[]`,
 * never expanded question content, so no graded secret is reachable through it either
 * way. `undefined` (not a thrown error) when the test does not exist or is soft-deleted —
 * `ModerationService` maps that to `404 NOT_FOUND`, its own domain error catalogue, not
 * this module's.
 *
 * Lives inside `backend/src/assessment` (not `backend/src/moderation`) because it needs
 * `AssessmentRepository`, which stays a module-internal provider — see `AssessmentModule`'s
 * own doc comment for why that repository is never exported. This service IS exported,
 * narrowly, the same pattern `AssessmentSnapshotSourceRepository` already uses for a
 * different secret-adjacent read: a small, single-purpose file the guard can watch on its
 * own, injected by exactly the one caller that needs it.
 */
@Injectable()
export class AssessmentModerationReadService {
  constructor(private readonly repository: AssessmentRepository) {}

  async getTestDetailForModeration(
    testId: string,
  ): Promise<TestAuthoringDetailResponse | undefined> {
    const row = await this.repository.findTestById(testId);
    if (row === undefined) {
      return undefined;
    }
    const translations = await this.repository.listTestTranslations(testId);
    const poolRows = await this.repository.listPoolEntries(testId);
    const latestReview = await this.repository.findLatestReview(testId);
    return {
      ...mapTestItem(row, translations),
      pool: poolRows.map((entry) => ({
        questionId: entry.questionId,
        sortOrder: entry.sortOrder,
        pointsOverride: entry.pointsOverride,
      })),
      latestReview: mapLatestReview(latestReview),
    };
  }
}
