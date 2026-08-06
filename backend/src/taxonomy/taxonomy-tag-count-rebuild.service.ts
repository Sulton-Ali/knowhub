import { Injectable } from '@nestjs/common';

import { TaxonomyRepository } from './taxonomy.repository';

@Injectable()
export class TaxonomyTagCountRebuildService {
  constructor(private readonly repository: TaxonomyRepository) {}

  async rebuildAll(): Promise<void> {
    await this.repository.rebuildAllTagUsageCounts();
  }
}
