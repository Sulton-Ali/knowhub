import { Injectable } from '@nestjs/common';

import type { LocaleCode } from '@knowhub/contracts';

import { search_outbox } from '../db/schema/search.schema';
import type { DbTransaction } from './search-outbox.types';

export type SearchOutboxEntity = 'content' | 'library';
export type SearchOutboxOp = 'upsert' | 'delete';

export type SearchOutboxEnqueueInput = {
  entity: SearchOutboxEntity;
  entityId: string;
  /** `null` = every locale of this entity (docs/04-DATA-MODEL.md § 11). */
  locale: LocaleCode | null;
  op: SearchOutboxOp;
};

/**
 * Inserts into `search_outbox` using the caller's open transaction (ADR-002).
 * Never call from request code after commit or on a separate connection.
 */
@Injectable()
export class SearchOutboxWriter {
  async enqueue(tx: DbTransaction, input: SearchOutboxEnqueueInput): Promise<void> {
    await tx.insert(search_outbox).values({
      entity: input.entity,
      entityId: input.entityId,
      locale: input.locale,
      op: input.op,
    });
  }
}
