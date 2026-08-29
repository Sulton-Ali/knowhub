import { Injectable, Logger } from '@nestjs/common';

import { CertificatesService } from '../certificates.service';
import {
  CERTIFICATE_RECONCILE_BATCH_SIZE,
  CERTIFICATE_RECONCILE_MIN_AGE_MINUTES,
  CERTIFICATE_RENDER_MAX_FAILURES,
  CERTIFICATE_RENDER_SWEEP_BATCH_SIZE,
  CERTIFICATE_RENDER_SWEEP_MIN_AGE_MINUTES,
} from './certificate-render.constants';
import { CertificateRenderRepository } from './certificate-render.repository';
import { CertificateRenderService } from './certificate-render.service';

export type CertificateRenderSweepResult = {
  /** How many stale unrendered, non-revoked, non-poisoned certificates
   * `findStaleUnrenderedIds` found. */
  found: number;
  /** Rendered successfully this run (or already handled by the time this ran — `render`
   * itself is idempotent, so a "no-op" and a "rendered" both count here as `succeeded`). */
  succeeded: number;
  /** `render` threw for this certificate — logged loudly, does not stop the rest of the
   * batch (the same "one bad row must not starve the others" reasoning
   * `AttemptsSweepService` documents for its own batch loop). Also increments the
   * certificate's own `render_failure_count` (T8 fix-pass MAJOR 2). */
  failed: number;
  /** Passing terminal attempts on a `grants_certificate` test found with no matching
   * `certificates` row (T8 fix-pass MAJOR 3 — reconciliation half of the sweep). */
  reconciledFound: number;
  /** `issueForAttempt` succeeded for a reconciliation candidate. */
  reconciledIssued: number;
  /** `issueForAttempt` threw for a reconciliation candidate — logged, does not stop the
   * rest of that batch either. */
  reconciledFailed: number;
};

/**
 * The catch-up sweep's actual work (this task's design note: "the backstop for lost
 * enqueues"). Runs two passes every tick, reconciliation before rendering:
 *
 * 1. **Reconciliation** (T8 fix-pass MAJOR 3, review finding on T7): T7's grading path
 *    issues a certificate post-commit, with no client left to retry a transient failure on
 *    that call once grading has already committed. This finds passing terminal attempts on
 *    `grants_certificate` tests with no matching `certificates` row yet, and calls the
 *    existing, idempotent `CertificatesService#issueForAttempt` for each — the exact same
 *    "sweep calls the service in-process rather than fanning out through a queue" shape
 *    `AttemptsSweepService.sweepOnce` uses for grading, applied here to issuance instead.
 * 2. **Render** — calls `CertificateRenderService.render` directly, in-process, for each
 *    stale-unrendered candidate, same reasoning.
 *
 * See `docs/04-DATA-MODEL.md` § 8 for the full poison-row and reconciliation rules.
 */
@Injectable()
export class CertificateRenderSweepService {
  private readonly logger = new Logger(CertificateRenderSweepService.name);

  constructor(
    private readonly repository: CertificateRenderRepository,
    private readonly renderService: CertificateRenderService,
    private readonly certificatesService: CertificatesService,
  ) {}

  async sweepOnce(): Promise<CertificateRenderSweepResult> {
    // Guarded individually (T8 third fix-pass MINOR D) — a throw in the reconciliation
    // pass or either poison-count log must not stop the render pass from running this
    // tick; only the failing piece degrades (to a zeroed reconciliation result, or a
    // missed observability log), never the whole sweep.
    let reconciliation: {
      reconciledFound: number;
      reconciledIssued: number;
      reconciledFailed: number;
    };
    try {
      reconciliation = await this.reconcileMissingCertificates();
    } catch (error) {
      this.logger.error(
        `certificate_render_sweep_reconcile_pass_failed error=${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      reconciliation = { reconciledFound: 0, reconciledIssued: 0, reconciledFailed: 0 };
    }

    const ids = await this.repository.findStaleUnrenderedIds(
      CERTIFICATE_RENDER_SWEEP_MIN_AGE_MINUTES,
      CERTIFICATE_RENDER_SWEEP_BATCH_SIZE,
      CERTIFICATE_RENDER_MAX_FAILURES,
    );

    try {
      await this.logPoisonedCountIfAny();
    } catch (error) {
      this.logger.error(
        `certificate_render_sweep_poison_log_failed error=${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    try {
      await this.logReconciliationPoisonedCountIfAny();
    } catch (error) {
      this.logger.error(
        `certificate_render_sweep_reconcile_poison_log_failed error=${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    const result: CertificateRenderSweepResult = {
      found: ids.length,
      succeeded: 0,
      failed: 0,
      ...reconciliation,
    };

    for (const certificateId of ids) {
      try {
        await this.renderService.render(certificateId);
        result.succeeded += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(
          `certificate_render_sweep_failed certificateId=${certificateId} error=${message}`,
        );
        result.failed += 1;
        try {
          await this.repository.recordRenderFailure(certificateId, message);
        } catch (recordError) {
          this.logger.error(
            `certificate_render_sweep_failure_record_failed certificateId=${certificateId} error=${
              recordError instanceof Error ? recordError.message : String(recordError)
            }`,
          );
        }
      }
    }

    return result;
  }

  /** Observability for the poison-row exclusion (T8 fix-pass MAJOR 2) — a poisoned row is,
   * by design, never surfaced by `findStaleUnrenderedIds` again on its own, so without this
   * it would silently vanish from view rather than showing up as "still broken, skipped". */
  private async logPoisonedCountIfAny(): Promise<void> {
    const poisoned = await this.repository.countStalePoisoned(
      CERTIFICATE_RENDER_SWEEP_MIN_AGE_MINUTES,
      CERTIFICATE_RENDER_MAX_FAILURES,
    );
    if (poisoned > 0) {
      this.logger.error(
        `certificate_render_sweep_poisoned_skipped count=${poisoned} maxFailures=${CERTIFICATE_RENDER_MAX_FAILURES}`,
      );
    }
  }

  /** Observability for the reconciliation poison-attempt exclusion (T8 third fix-pass
   * MAJOR B), the same reasoning `logPoisonedCountIfAny` gives for the render half. */
  private async logReconciliationPoisonedCountIfAny(): Promise<void> {
    const poisoned = await this.repository.countReconciliationPoisoned(
      CERTIFICATE_RECONCILE_MIN_AGE_MINUTES,
      CERTIFICATE_RENDER_MAX_FAILURES,
    );
    if (poisoned > 0) {
      this.logger.error(
        `certificate_render_sweep_reconcile_poisoned_skipped count=${poisoned} maxFailures=${CERTIFICATE_RENDER_MAX_FAILURES}`,
      );
    }
  }

  private async reconcileMissingCertificates(): Promise<{
    reconciledFound: number;
    reconciledIssued: number;
    reconciledFailed: number;
  }> {
    // `maxFailures` shares `CERTIFICATE_RENDER_MAX_FAILURES` with the render half (T8
    // third fix-pass MAJOR B) — both mean "give up re-selecting after five", not because
    // one derives from the other, same coincidence `findStaleUnrenderedIds`'s own doc
    // comment already notes for the render side.
    const attemptIds = await this.repository.findAttemptsMissingCertificates(
      CERTIFICATE_RECONCILE_MIN_AGE_MINUTES,
      CERTIFICATE_RECONCILE_BATCH_SIZE,
      CERTIFICATE_RENDER_MAX_FAILURES,
    );

    let reconciledIssued = 0;
    let reconciledFailed = 0;
    for (const attemptId of attemptIds) {
      try {
        await this.certificatesService.issueForAttempt(attemptId);
        reconciledIssued += 1;
        try {
          await this.repository.clearIssuanceFailure(attemptId);
        } catch (clearError) {
          this.logger.error(
            `certificate_reconcile_clear_failure_failed attemptId=${attemptId} error=${
              clearError instanceof Error ? clearError.message : String(clearError)
            }`,
          );
        }
      } catch (error) {
        reconciledFailed += 1;
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(
          `certificate_reconcile_issue_failed attemptId=${attemptId} error=${message}`,
        );
        // Guarded (T8 third fix-pass MAJOR A's lesson): a failure to record the failure
        // must not itself throw and stop the rest of this batch.
        try {
          await this.repository.recordIssuanceFailure(attemptId, message);
        } catch (recordError) {
          this.logger.error(
            `certificate_reconcile_failure_record_failed attemptId=${attemptId} error=${
              recordError instanceof Error ? recordError.message : String(recordError)
            }`,
          );
        }
      }
    }

    return { reconciledFound: attemptIds.length, reconciledIssued, reconciledFailed };
  }
}
