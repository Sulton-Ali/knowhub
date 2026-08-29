import { Injectable } from '@nestjs/common';

import { LeaderboardMaterialiseRepository } from './leaderboard-materialise.repository';

export type LeaderboardMaterialiseResult = { rowsWritten: number };

/** The processor's service half — supplies the real "now" `LeaderboardMaterialiseRepository.
 * materialise` uses for the `monthly`/`weekly` boundaries; the repository decides nothing
 * about which instant to use. Mirrors `ScoringRebuildService`'s processor/repository split. */
@Injectable()
export class LeaderboardMaterialiseService {
  constructor(private readonly repository: LeaderboardMaterialiseRepository) {}

  async materialise(): Promise<LeaderboardMaterialiseResult> {
    return this.repository.materialise(new Date());
  }
}
