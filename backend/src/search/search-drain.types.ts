import type { InferSelectModel } from 'drizzle-orm';

import type { search_outbox } from '../db/schema/search.schema';

export type SearchOutboxRow = InferSelectModel<typeof search_outbox>;

export type Phase3SearchEntity = 'content' | 'library';

export type MeiliBatchPlan = {
  indexUid: string;
  upserts: Record<string, unknown>[];
  deleteIds: string[];
};
