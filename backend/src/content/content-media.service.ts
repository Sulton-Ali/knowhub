import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import {
  ErrorCode,
  type ContentGalleryItem,
  type PutContentMediaRequest,
} from '@knowhub/contracts';

import type { Env } from '../config/env.schema';
import { MediaRepository } from '../media/media.repository';
import { assertContentOwner, throwContentDomainError } from './content-domain.error';
import { buildGalleryItems } from './content-gallery-hydration';
import { buildPublicCoverMap, indexReadyCoverBundles } from './content-public-cover';
import { ContentMediaRepository, type ReplaceGalleryItemInput } from './content-media.repository';
import { ContentRepository } from './content.repository';

@Injectable()
export class ContentMediaService {
  constructor(
    private readonly contentMediaRepository: ContentMediaRepository,
    private readonly contentRepository: ContentRepository,
    private readonly mediaRepository: MediaRepository,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * Shared by both read surfaces (`GET /content/mine/{id}`, `GET /content/{slug}`) and
   * the write response — one hydration path, per docs/05-API.md § Gallery's "deliberately
   * identical on both reads" ruling.
   */
  async hydrateGallery(contentId: string): Promise<ContentGalleryItem[]> {
    const rows = await this.contentMediaRepository.listByContentId(contentId);
    if (rows.length === 0) {
      return [];
    }
    const mediaIds = [...new Set(rows.map((row) => row.mediaId))];
    const variantRows = await this.contentRepository.listReadyCoverVariantsForMediaIds(mediaIds);
    const bundles = indexReadyCoverBundles(variantRows);
    const baseUrl = this.config.get('S3_PUBLIC_BASE_URL', { infer: true });
    const coverMap = buildPublicCoverMap(bundles.values(), baseUrl);
    return buildGalleryItems(rows, coverMap);
  }

  /**
   * `PUT /content/{id}/media` — full-array replacement inside one transaction, `draft`/
   * `rejected` only, reopens a `rejected` item to `draft` on success. Same editable gate
   * and same `coverMediaId` ownership/readiness checks `ContentService#patchContent`
   * already applies (docs/05-API.md § Gallery) — duplicated here, not imported, because
   * `ContentService#assertEditable`/`#validateCoverMedia` are private to that class.
   */
  async replaceGallery(
    userId: string,
    contentId: string,
    body: PutContentMediaRequest,
  ): Promise<ContentGalleryItem[]> {
    const row = await this.contentRepository.findItemById(contentId);
    if (row === undefined) {
      throwContentDomainError(ErrorCode.NOT_FOUND);
    }
    assertContentOwner(row.authorId, userId);
    if (row.status !== 'draft' && row.status !== 'rejected') {
      throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'status', code: 'NOT_EDITABLE' }],
      });
    }

    const seen = new Set<string>();
    for (const item of body.items) {
      if (seen.has(item.mediaId)) {
        throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'items', code: 'DUPLICATE_MEDIA_ID' }],
        });
      }
      seen.add(item.mediaId);
    }

    const replaceInputs: ReplaceGalleryItemInput[] = [];
    for (let index = 0; index < body.items.length; index += 1) {
      const item = body.items[index]!;
      const asset = await this.mediaRepository.findAssetById(item.mediaId);
      if (asset === undefined) {
        throwContentDomainError(ErrorCode.NOT_FOUND);
      }
      if (asset.ownerId !== userId) {
        throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: `items[${index}].mediaId`, code: 'INVALID_MEDIA' }],
        });
      }
      if (asset.status !== 'ready') {
        throwContentDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: `items[${index}].mediaId`, code: 'MEDIA_NOT_READY' }],
        });
      }
      replaceInputs.push({ mediaId: item.mediaId, caption: item.caption ?? {} });
    }

    await this.contentMediaRepository.replaceGallery(contentId, replaceInputs);

    if (row.status === 'rejected') {
      await this.contentRepository.updateItem(contentId, { status: 'draft' });
    }

    return this.hydrateGallery(contentId);
  }
}
