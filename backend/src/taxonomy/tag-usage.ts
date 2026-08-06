import { eq, inArray, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import type { ContentStatus } from '@knowhub/contracts';

import { content_items, content_tags } from '../db/schema/content.schema';
import type * as schema from '../db/schema';
import { tags } from '../db/schema/taxonomy.schema';

type Tx = Pick<NodePgDatabase<typeof schema>, 'update' | 'select'>;

/** Published, non-deleted content is the only membership that affects `usage_count`. */
export function countsTowardTagUsage(status: ContentStatus, deletedAt: Date | null): boolean {
  return status === 'published' && deletedAt === null;
}

/**
 * Denormalized counter — rebuildable via `content_tags` ⋈ published `content_items`
 * (see `TagCountRebuildService`). Must be updated in the same transaction as tag attach/detach
 * or publish/archive/delete transitions.
 */
export async function adjustTagUsageCounts(tx: Tx, tagIds: string[], delta: number): Promise<void> {
  if (tagIds.length === 0 || delta === 0) {
    return;
  }
  const uniqueIds = [...new Set(tagIds)];
  await tx
    .update(tags)
    .set({
      usageCount: sql`GREATEST(0, ${tags.usageCount} + ${delta})`,
    })
    .where(inArray(tags.id, uniqueIds));
}

export async function listTagIdsForContentInTx(
  tx: Tx,
  contentId: string,
): Promise<string[]> {
  const rows = await tx
    .select({ tagId: content_tags.tagId })
    .from(content_tags)
    .where(eq(content_tags.contentId, contentId));
  return rows.map((row) => row.tagId);
}

export async function loadContentItemForTagCount(
  tx: Tx,
  contentId: string,
): Promise<{ status: ContentStatus; deletedAt: Date | null } | undefined> {
  const [row] = await tx
    .select({
      status: content_items.status,
      deletedAt: content_items.deletedAt,
    })
    .from(content_items)
    .where(eq(content_items.id, contentId))
    .limit(1);
  return row;
}
