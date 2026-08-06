import { Inject, Injectable, Logger } from '@nestjs/common';

import { LIBRARY_LINKCHECK_BATCH_SIZE } from './library-linkcheck.constants';
import { probeLibraryUrl } from './library-linkcheck-probe';
import { LIBRARY_LINK_PROBE, type LibraryLinkProbePort } from './library-linkcheck.port';
import { LibraryRepository } from './library.repository';

function safeErrorReason(error: unknown): string {
  if (error instanceof Error) {
    return error.name;
  }
  return 'unknown';
}

@Injectable()
export class LibraryLinkcheckDefaultProbe implements LibraryLinkProbePort {
  probe(url: string): Promise<boolean> {
    return probeLibraryUrl(url);
  }
}

@Injectable()
export class LibraryLinkcheckService {
  private readonly logger = new Logger(LibraryLinkcheckService.name);

  constructor(
    private readonly repository: LibraryRepository,
    @Inject(LIBRARY_LINK_PROBE) private readonly probe: LibraryLinkProbePort,
  ) {}

  async runSweep(): Promise<{ checked: number }> {
    const items = await this.repository.listItemsForLinkCheck(LIBRARY_LINKCHECK_BATCH_SIZE);
    const lastCheckedAt = new Date();
    let checked = 0;

    for (const item of items) {
      try {
        const reachable = await this.probe.probe(item.url);
        await this.repository.setLinkCheckResult(item.id, reachable, lastCheckedAt);
      } catch (error: unknown) {
        this.logger.warn(
          `library_linkcheck_item_failed id=${item.id} reason=${safeErrorReason(error)}`,
        );
        await this.repository.setLinkCheckResult(item.id, false, lastCheckedAt);
      }
      checked += 1;
    }

    return { checked };
  }
}
