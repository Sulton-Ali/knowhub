import { Inject, Injectable } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';

import type { GalleryCaption } from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { content_media } from '../db/schema/content.schema';

export type ContentMediaRow = typeof content_media.$inferSelect;

export type ReplaceGalleryItemInput = {
  mediaId: string;
  caption: GalleryCaption;
};

@Injectable()
export class ContentMediaRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  async listByContentId(contentId: string): Promise<ContentMediaRow[]> {
    return this.dbClient.db
      .select()
      .from(content_media)
      .where(eq(content_media.contentId, contentId))
      .orderBy(asc(content_media.sortOrder));
  }

  /**
   * Full-list replacement (delete + insert in one transaction), never an in-place
   * `sort_order` update — mirrors `PathsRepository#replaceItems`. `content_media`'s
   * primary key is `(content_id, media_id)`, not `(content_id, sort_order)`, so there is
   * no uniqueness hazard to dodge here the way paths' `UNIQUE (path_id, sort_order)`
   * forces a delete-then-reinsert; this still does one, for the same "one endpoint, one
   * transaction, no partial write" reason (docs/05-API.md § Gallery).
   */
  async replaceGallery(contentId: string, items: ReplaceGalleryItemInput[]): Promise<void> {
    await this.dbClient.db.transaction(async (tx) => {
      await tx.delete(content_media).where(eq(content_media.contentId, contentId));
      if (items.length === 0) {
        return;
      }
      await tx.insert(content_media).values(
        items.map((item, index) => ({
          contentId,
          mediaId: item.mediaId,
          sortOrder: index,
          caption: item.caption,
        })),
      );
    });
  }
}
