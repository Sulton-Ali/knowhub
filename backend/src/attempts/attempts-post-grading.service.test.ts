import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { AttemptsPostGradingService } from './attempts-post-grading.service';

/**
 * `AttemptsPostGradingService` — unit-level (stubbed dependencies), same discipline as
 * `attempts-sweep.service.test.ts`: this file pins the ORCHESTRATION contract — ordering,
 * the guarded "collect, never throw" failure posture (acceptance 6 of this task), and the
 * certificate-eligibility gate — not what a real `evaluateBadgesForUser`/`issueForAttempt`
 * do against real Postgres (covered by the Testcontainers suites this task also extends).
 */

const USER_ID = 'user-1';
const ATTEMPT_ID = '00000000-0000-4000-8000-000000000001';
const TEST_ID = '00000000-0000-4000-8000-000000000002';

function buildService(overrides?: {
  profileLocale?: string | undefined;
  grantsCertificate?: boolean;
  grantsCertificateThrows?: boolean;
  badgesThrows?: boolean;
  certificateThrows?: boolean;
  rebuildThrows?: boolean;
  leaderboardThrows?: boolean;
  pathCompletionsThrows?: boolean;
}) {
  const calls: string[] = [];

  const reviewRepository = {
    findProfileLocale: vi
      .fn()
      .mockResolvedValue(
        overrides && 'profileLocale' in overrides ? overrides.profileLocale : 'ru',
      ),
    findTestGrantsCertificate: vi.fn(async () => {
      if (overrides?.grantsCertificateThrows) {
        throw new Error('eligibility read boom');
      }
      return overrides?.grantsCertificate ?? true;
    }),
  };

  const badgesEvaluationService = {
    evaluateBadgesForUser: vi.fn(async () => {
      calls.push('badges');
      if (overrides?.badgesThrows) {
        throw new Error('badge evaluation boom');
      }
      return [{ slug: 'first-pass', name: 'First Pass' }];
    }),
  };

  const certificatesService = {
    issueForAttempt: vi.fn(async () => {
      calls.push('certificate');
      if (overrides?.certificateThrows) {
        throw new Error('certificate issuance boom');
      }
      return { code: 'CERT-CODE-1' };
    }),
  };

  const scoringRebuildQueue = {
    enqueueUserRebuild: vi.fn(async () => {
      calls.push('rebuild-enqueue');
      if (overrides?.rebuildThrows) {
        throw new Error('enqueue boom');
      }
    }),
  };

  const leaderboardQueue = {
    enqueueDebouncedMaterialise: vi.fn(async () => {
      calls.push('leaderboard-enqueue');
      if (overrides?.leaderboardThrows) {
        throw new Error('leaderboard enqueue boom');
      }
    }),
  };

  const pathsRepository = {
    completePublishedTestItemsForUser: vi.fn(async () => {
      calls.push('path-completions');
      if (overrides?.pathCompletionsThrows) {
        throw new Error('path completions boom');
      }
    }),
  };

  const service = new AttemptsPostGradingService(
    reviewRepository as never,
    badgesEvaluationService as never,
    certificatesService as never,
    scoringRebuildQueue as never,
    leaderboardQueue as never,
    pathsRepository as never,
  );

  return {
    service,
    calls,
    reviewRepository,
    badgesEvaluationService,
    certificatesService,
    scoringRebuildQueue,
    leaderboardQueue,
    pathsRepository,
  };
}

describe('AttemptsPostGradingService.runAfterFreshPass', () => {
  it('runs badges before certificate issuance before the scoring-rebuild enqueue before the leaderboard enqueue, and resolves certificateCode', async () => {
    const { service, calls, leaderboardQueue } = buildService();

    const result = await service.runAfterFreshPass({
      userId: USER_ID,
      attemptId: ATTEMPT_ID,
      testId: TEST_ID,
    });

    expect(result).toEqual({
      newBadges: [{ slug: 'first-pass', name: 'First Pass' }],
      certificateCode: 'CERT-CODE-1',
    });
    // Ordering (hard constraint, this task): badges BEFORE certificate issuance, BEFORE
    // the scoring-rebuild enqueue (so the rebuild sees the committed certificate row and
    // does not undercount `user_stats.certificates_count`), BEFORE the leaderboard
    // enqueue.
    expect(calls.indexOf('badges')).toBeLessThan(calls.indexOf('certificate'));
    expect(calls.indexOf('certificate')).toBeLessThan(calls.indexOf('rebuild-enqueue'));
    expect(calls.indexOf('rebuild-enqueue')).toBeLessThan(calls.indexOf('leaderboard-enqueue'));
    expect(leaderboardQueue.enqueueDebouncedMaterialise).toHaveBeenCalledTimes(1);
    expect(calls).toContain('path-completions');
  });

  it("resolves badge translations against the student's PROFILE locale, not a hardcoded one", async () => {
    const { service, reviewRepository, badgesEvaluationService } = buildService({
      profileLocale: 'en',
    });

    await service.runAfterFreshPass({ userId: USER_ID, attemptId: ATTEMPT_ID, testId: TEST_ID });

    expect(reviewRepository.findProfileLocale).toHaveBeenCalledWith(USER_ID);
    expect(badgesEvaluationService.evaluateBadgesForUser).toHaveBeenCalledWith(USER_ID, 'en');
  });

  it("falls back to 'uz' when the student has no profile row yet", async () => {
    const { service, badgesEvaluationService } = buildService({ profileLocale: undefined });

    await service.runAfterFreshPass({ userId: USER_ID, attemptId: ATTEMPT_ID, testId: TEST_ID });

    expect(badgesEvaluationService.evaluateBadgesForUser).toHaveBeenCalledWith(USER_ID, 'uz');
  });

  it('does not call issueForAttempt at all when the test does not grant a certificate — the ordinary case, not a failure', async () => {
    const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service, certificatesService } = buildService({ grantsCertificate: false });

    const result = await service.runAfterFreshPass({
      userId: USER_ID,
      attemptId: ATTEMPT_ID,
      testId: TEST_ID,
    });

    expect(result.certificateCode).toBeUndefined();
    expect(certificatesService.issueForAttempt).not.toHaveBeenCalled();
    // The ordinary "no certificate for this test" case must never be logged as an error.
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('badge evaluation failing does not throw — degrades to newBadges: [], logs loudly, and still runs the rest of the chain', async () => {
    const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service, scoringRebuildQueue, certificatesService } = buildService({
      badgesThrows: true,
    });

    const result = await service.runAfterFreshPass({
      userId: USER_ID,
      attemptId: ATTEMPT_ID,
      testId: TEST_ID,
    });

    expect(result.newBadges).toEqual([]);
    expect(result.certificateCode).toBe('CERT-CODE-1');
    expect(scoringRebuildQueue.enqueueUserRebuild).toHaveBeenCalledTimes(1);
    expect(certificatesService.issueForAttempt).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy.mock.calls[0]?.[0]).toContain(USER_ID);
    errorSpy.mockRestore();
  });

  it('certificate issuance failing does not throw — degrades to certificateCode: undefined, logs loudly', async () => {
    const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service } = buildService({ certificateThrows: true });

    const result = await service.runAfterFreshPass({
      userId: USER_ID,
      attemptId: ATTEMPT_ID,
      testId: TEST_ID,
    });

    expect(result.certificateCode).toBeUndefined();
    expect(result.newBadges).toEqual([{ slug: 'first-pass', name: 'First Pass' }]);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy.mock.calls[0]?.[0]).toContain(ATTEMPT_ID);
    errorSpy.mockRestore();
  });

  it('the certificate eligibility read throwing does not throw — degrades to certificateCode: undefined, and still runs both enqueues (MAJOR 1 fix pass)', async () => {
    const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service, scoringRebuildQueue, leaderboardQueue } = buildService({
      grantsCertificateThrows: true,
    });

    const result = await service.runAfterFreshPass({
      userId: USER_ID,
      attemptId: ATTEMPT_ID,
      testId: TEST_ID,
    });

    expect(result.certificateCode).toBeUndefined();
    expect(result.newBadges).toEqual([{ slug: 'first-pass', name: 'First Pass' }]);
    expect(scoringRebuildQueue.enqueueUserRebuild).toHaveBeenCalledTimes(1);
    expect(leaderboardQueue.enqueueDebouncedMaterialise).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy.mock.calls[0]?.[0]).toContain(ATTEMPT_ID);
    errorSpy.mockRestore();
  });

  it('the scoring-rebuild enqueue failing does not throw and does not undo the already-resolved certificateCode', async () => {
    const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service } = buildService({ rebuildThrows: true });

    const result = await service.runAfterFreshPass({
      userId: USER_ID,
      attemptId: ATTEMPT_ID,
      testId: TEST_ID,
    });

    expect(result.certificateCode).toBe('CERT-CODE-1');
    expect(result.newBadges).toEqual([{ slug: 'first-pass', name: 'First Pass' }]);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();
  });

  it('the leaderboard enqueue failing does not throw and does not undo the already-resolved certificateCode', async () => {
    const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service } = buildService({ leaderboardThrows: true });

    const result = await service.runAfterFreshPass({
      userId: USER_ID,
      attemptId: ATTEMPT_ID,
      testId: TEST_ID,
    });

    expect(result.certificateCode).toBe('CERT-CODE-1');
    expect(result.newBadges).toEqual([{ slug: 'first-pass', name: 'First Pass' }]);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();
  });

  it('every step failing at once still returns a fully degraded result instead of throwing', async () => {
    const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service } = buildService({
      badgesThrows: true,
      certificateThrows: true,
      rebuildThrows: true,
      leaderboardThrows: true,
      pathCompletionsThrows: true,
    });

    await expect(
      service.runAfterFreshPass({ userId: USER_ID, attemptId: ATTEMPT_ID, testId: TEST_ID }),
    ).resolves.toEqual({ newBadges: [], certificateCode: undefined });
    expect(errorSpy).toHaveBeenCalledTimes(5);
    errorSpy.mockRestore();
  });

  it('completes path items for the passed test with the right (userId, testId) — P7-T9b', async () => {
    const { service, pathsRepository } = buildService();

    await service.runAfterFreshPass({ userId: USER_ID, attemptId: ATTEMPT_ID, testId: TEST_ID });

    expect(pathsRepository.completePublishedTestItemsForUser).toHaveBeenCalledWith(
      USER_ID,
      TEST_ID,
    );
  });

  it('path-completions write failing does not throw — logs loudly, and does not undo badges/certificate/enqueues', async () => {
    const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service, scoringRebuildQueue, leaderboardQueue } = buildService({
      pathCompletionsThrows: true,
    });

    const result = await service.runAfterFreshPass({
      userId: USER_ID,
      attemptId: ATTEMPT_ID,
      testId: TEST_ID,
    });

    expect(result).toEqual({
      newBadges: [{ slug: 'first-pass', name: 'First Pass' }],
      certificateCode: 'CERT-CODE-1',
    });
    expect(scoringRebuildQueue.enqueueUserRebuild).toHaveBeenCalledTimes(1);
    expect(leaderboardQueue.enqueueDebouncedMaterialise).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy.mock.calls[0]?.[0]).toContain(USER_ID);
    expect(errorSpy.mock.calls[0]?.[0]).toContain(TEST_ID);
    errorSpy.mockRestore();
  });
});

describe('AttemptsPostGradingService.resolveCertificateCode', () => {
  it('is safe to call standalone (the replay path) without touching badges at all', async () => {
    const { service, badgesEvaluationService, certificatesService } = buildService();

    const code = await service.resolveCertificateCode(ATTEMPT_ID, TEST_ID);

    expect(code).toBe('CERT-CODE-1');
    expect(certificatesService.issueForAttempt).toHaveBeenCalledTimes(1);
    expect(badgesEvaluationService.evaluateBadgesForUser).not.toHaveBeenCalled();
  });
});
