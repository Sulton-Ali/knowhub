import { Injectable, Logger } from '@nestjs/common';

import {
  CERTIFICATE_RENDER_SWEEP_BATCH_SIZE,
  CERTIFICATE_RENDER_SWEEP_MIN_AGE_MINUTES,
} from './certificate-render.constants';
import { CertificateRenderRepository } from './certificate-render.repository';
import { CertificateRenderService } from './certificate-render.service';

export type CertificateRenderSweepResult = {
  /** How many stale unrendered, non-revoked certificates `findStaleUnrenderedIds` found. */
  found: number;
  /** Rendered successfully this run (or already handled by the time this ran — `render`
   * itself is idempotent, so a "no-op" and a "rendered" both count here as `succeeded`). */
  succeeded: number;
  /** `render` threw for this certificate — logged loudly, does not stop the rest of the
   * batch (the same "one bad row must not starve the others" reasoning
   * `AttemptsSweepService` documents for its own batch loop). */
  failed: number;
};

/**
 * The catch-up sweep's actual work (this task's design note: "the backstop for lost
 * enqueues"). Calls `CertificateRenderService.render` directly, in-process, for each
 * candidate — the same shape `AttemptsSweepService.sweepOnce` uses for grading, rather
 * than fanning candidates back out through `CertificateRenderQueueService.enqueueRender`
 * (which would just be a slower, Redis-round-tripping way to call the same idempotent
 * method).
 */
@Injectable()
export class CertificateRenderSweepService {
  private readonly logger = new Logger(CertificateRenderSweepService.name);

  constructor(
    private readonly repository: CertificateRenderRepository,
    private readonly renderService: CertificateRenderService,
  ) {}

  async sweepOnce(): Promise<CertificateRenderSweepResult> {
    const ids = await this.repository.findStaleUnrenderedIds(
      CERTIFICATE_RENDER_SWEEP_MIN_AGE_MINUTES,
      CERTIFICATE_RENDER_SWEEP_BATCH_SIZE,
    );

    const result: CertificateRenderSweepResult = { found: ids.length, succeeded: 0, failed: 0 };

    for (const certificateId of ids) {
      try {
        await this.renderService.render(certificateId);
        result.succeeded += 1;
      } catch (error) {
        this.logger.error(
          `certificate_render_sweep_failed certificateId=${certificateId} error=${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        result.failed += 1;
      }
    }

    return result;
  }
}
