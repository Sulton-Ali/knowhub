import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import type { MediaAssetStatus, UploadIntentRequest } from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { media_assets, media_variants } from '../db/schema/media.schema';

export type MediaAssetRow = typeof media_assets.$inferSelect;

export type MediaVariantRow = typeof media_variants.$inferSelect;

export type InsertPendingMediaInput = UploadIntentRequest & {
  ownerId: string;
  objectKey: string;
  id: string;
};

@Injectable()
export class MediaRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  async insertPendingAsset(input: InsertPendingMediaInput): Promise<MediaAssetRow> {
    const [row] = await this.dbClient.db
      .insert(media_assets)
      .values({
        id: input.id,
        ownerId: input.ownerId,
        objectKey: input.objectKey,
        mimeType: input.mimeType,
        byteSize: input.byteSize,
        status: 'pending',
      })
      .returning();
    if (!row) {
      throw new Error('media_assets insert returned no row');
    }
    return row;
  }

  async findAssetById(mediaId: string): Promise<MediaAssetRow | undefined> {
    const [row] = await this.dbClient.db
      .select()
      .from(media_assets)
      .where(eq(media_assets.id, mediaId))
      .limit(1);
    return row;
  }

  async listVariantsByMediaId(mediaId: string): Promise<MediaVariantRow[]> {
    return this.dbClient.db
      .select()
      .from(media_variants)
      .where(eq(media_variants.mediaId, mediaId));
  }

  async countAssets(): Promise<number> {
    const rows = await this.dbClient.db.select({ id: media_assets.id }).from(media_assets);
    return rows.length;
  }
}

export function mapAssetStatus(status: MediaAssetRow['status']): MediaAssetStatus {
  return status;
}
