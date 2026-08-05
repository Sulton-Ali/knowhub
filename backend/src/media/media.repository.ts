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

export type PersistMediaVariantInput = {
  label: string;
  format: string;
  objectKey: string;
  width: number;
  height: number;
  byteSize: number;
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

  async deleteVariantsByMediaId(mediaId: string): Promise<void> {
    await this.dbClient.db.delete(media_variants).where(eq(media_variants.mediaId, mediaId));
  }

  async markAssetFailed(mediaId: string, failureReason: string): Promise<void> {
    await this.dbClient.db.transaction(async (tx) => {
      await tx.delete(media_variants).where(eq(media_variants.mediaId, mediaId));
      await tx
        .update(media_assets)
        .set({
          status: 'failed',
          failureReason,
          width: null,
          height: null,
          blurhash: null,
          checksum: null,
        })
        .where(eq(media_assets.id, mediaId));
    });
  }

  async persistProcessedAsset(input: {
    mediaId: string;
    mimeType: string;
    width: number;
    height: number;
    blurhash: string;
    checksum: string;
    variants: PersistMediaVariantInput[];
  }): Promise<void> {
    await this.dbClient.db.transaction(async (tx) => {
      await tx.delete(media_variants).where(eq(media_variants.mediaId, input.mediaId));
      if (input.variants.length > 0) {
        await tx.insert(media_variants).values(
          input.variants.map((variant) => ({
            mediaId: input.mediaId,
            label: variant.label,
            format: variant.format,
            objectKey: variant.objectKey,
            width: variant.width,
            height: variant.height,
            byteSize: variant.byteSize,
          })),
        );
      }
      await tx
        .update(media_assets)
        .set({
          status: 'ready',
          mimeType: input.mimeType,
          width: input.width,
          height: input.height,
          blurhash: input.blurhash,
          checksum: input.checksum,
          failureReason: null,
        })
        .where(eq(media_assets.id, input.mediaId));
    });
  }
}

export function mapAssetStatus(status: MediaAssetRow['status']): MediaAssetStatus {
  return status;
}
