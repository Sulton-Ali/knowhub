import { Injectable } from '@nestjs/common';

import { ScoringRebuildRepository } from './scoring-rebuild.repository';
import type { ScoringRebuildJobPayload } from './scoring-rebuild.job';

export type ScoringRebuildResult = { usersUpdated: number };

/** The processor's service half — decides full vs per-user from the job payload, the
 * repository decides nothing about which one runs. */
@Injectable()
export class ScoringRebuildService {
  constructor(private readonly repository: ScoringRebuildRepository) {}

  async rebuild(payload: ScoringRebuildJobPayload): Promise<ScoringRebuildResult> {
    if (payload.userId !== undefined) {
      await this.repository.rebuildForUser(payload.userId);
      return { usersUpdated: 1 };
    }
    return this.repository.rebuildAll();
  }
}
