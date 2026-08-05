import { createHash } from 'node:crypto';

import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { MediaVariantFormat } from '@knowhub/contracts';
import { encode as encodeBlurhash } from 'blurhash';
import sharp from 'sharp';

import type { Env } from '../config/env.schema';
import {
  MEDIA_BLURHASH_MAX_EDGE_PX,
  MEDIA_VARIANT_FORMATS_ORDER,
  MEDIA_VARIANT_LABELS_ORDER,
  MEDIA_VARIANT_MAX_EDGE_PX,
  STORAGE_PORT,
  mediaVariantObjectKey,
} from './media.constants';
import type { PersistMediaVariantInput } from './media.repository';
import { MediaRepository } from './media.repository';
import type { StoragePort } from './storage.port';

const SHARP_FORMAT_TO_MIME: Record<string, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  avif: 'image/avif',
  gif: 'image/gif',
  tiff: 'image/tiff',
};

const VARIANT_FORMAT_CONTENT_TYPE: Record<MediaVariantFormat, string> = {
  avif: 'image/avif',
  webp: 'image/webp',
  jpeg: 'image/jpeg',
};

function isObjectMissingError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    return false;
  }
  const code = (err as Error & { code?: string }).code;
  if (code === 'NoSuchKey' || code === 'NotFound') {
    return true;
  }
  const message = err.message.toLowerCase();
  return message.includes('not found') || message.includes('nosuchkey');
}

function fitLongestEdge(
  width: number,
  height: number,
  maxEdge: number,
): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxEdge) {
    return { width, height };
  }
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

@Injectable()
export class MediaProcessService {
  private readonly logger = new Logger(MediaProcessService.name);

  constructor(
    private readonly mediaRepository: MediaRepository,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async process(mediaId: string): Promise<void> {
    const asset = await this.mediaRepository.findAssetById(mediaId);
    if (asset === undefined) {
      this.logger.warn(`media.process skipped — unknown mediaId=${mediaId}`);
      return;
    }

    if (asset.status === 'ready') {
      return;
    }

    if (asset.status !== 'pending' && asset.status !== 'failed') {
      this.logger.warn(`media.process skipped — status=${asset.status} mediaId=${mediaId}`);
      return;
    }

    const originalsBucket = this.config.get('S3_BUCKET_ORIGINALS', { infer: true });
    const mediaBucket = this.config.get('S3_BUCKET_MEDIA', { infer: true });

    let originalBytes: Buffer;
    try {
      originalBytes = await this.storage.getObject(originalsBucket, asset.objectKey);
    } catch (err) {
      if (isObjectMissingError(err)) {
        await this.mediaRepository.markAssetFailed(mediaId, 'original_not_found');
        return;
      }
      throw err;
    }

    const checksum = createHash('sha256').update(originalBytes).digest('hex');

    try {
      await this.storage.ensureBucket(mediaBucket);

      const oriented = sharp(originalBytes, { failOn: 'error' }).rotate();
      const meta = await oriented.metadata();
      if (meta.width === undefined || meta.height === undefined || meta.format === undefined) {
        await this.mediaRepository.markAssetFailed(mediaId, 'invalid_image_metadata');
        return;
      }

      const mimeType = SHARP_FORMAT_TO_MIME[meta.format];
      if (mimeType === undefined) {
        await this.mediaRepository.markAssetFailed(mediaId, 'unsupported_image_format');
        return;
      }

      const sourceWidth = meta.width;
      const sourceHeight = meta.height;

      const blurhash = await this.encodeBlurhashFromImage(oriented, sourceWidth, sourceHeight);

      const variants: PersistMediaVariantInput[] = [];

      for (const label of MEDIA_VARIANT_LABELS_ORDER) {
        const maxEdge = MEDIA_VARIANT_MAX_EDGE_PX[label];
        const target = fitLongestEdge(sourceWidth, sourceHeight, maxEdge);

        for (const format of MEDIA_VARIANT_FORMATS_ORDER) {
          const encoded = await this.encodeVariant(oriented, target.width, target.height, format);
          const objectKey = mediaVariantObjectKey(mediaId, label, format);
          await this.storage.putObject({
            bucket: mediaBucket,
            objectKey,
            body: encoded.buffer,
            contentType: VARIANT_FORMAT_CONTENT_TYPE[format],
          });
          variants.push({
            label,
            format,
            objectKey,
            width: encoded.width,
            height: encoded.height,
            byteSize: encoded.buffer.length,
          });
        }
      }

      await this.mediaRepository.persistProcessedAsset({
        mediaId,
        mimeType,
        width: sourceWidth,
        height: sourceHeight,
        blurhash,
        checksum,
        variants,
      });
    } catch (err) {
      const failureReason = classifyProcessFailure(err);
      await this.mediaRepository.markAssetFailed(mediaId, failureReason);
      if (failureReason === 'process_failed') {
        this.logger.error(
          `media.process failed mediaId=${mediaId}`,
          err instanceof Error ? err.stack : err,
        );
      }
    }
  }

  private async encodeBlurhashFromImage(
    oriented: sharp.Sharp,
    sourceWidth: number,
    sourceHeight: number,
  ): Promise<string> {
    const thumb = fitLongestEdge(sourceWidth, sourceHeight, MEDIA_BLURHASH_MAX_EDGE_PX);
    const { data, info } = await oriented
      .clone()
      .resize(thumb.width, thumb.height, { fit: 'inside', withoutEnlargement: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    return encodeBlurhash(new Uint8ClampedArray(data), info.width, info.height, 4, 4);
  }

  private async encodeVariant(
    oriented: sharp.Sharp,
    width: number,
    height: number,
    format: MediaVariantFormat,
  ): Promise<{ buffer: Buffer; width: number; height: number }> {
    let pipeline = oriented.clone().resize(width, height, {
      fit: 'inside',
      withoutEnlargement: true,
    });

    switch (format) {
      case 'avif':
        pipeline = pipeline.avif({ quality: 50 });
        break;
      case 'webp':
        pipeline = pipeline.webp({ quality: 80 });
        break;
      case 'jpeg':
        pipeline = pipeline.jpeg({ quality: 85, mozjpeg: true });
        break;
      default: {
        const _exhaustive: never = format;
        throw new Error(`unsupported variant format: ${_exhaustive}`);
      }
    }

    const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
    if (info.width === undefined || info.height === undefined) {
      throw new Error('variant_missing_dimensions');
    }
    return { buffer: data, width: info.width, height: info.height };
  }
}

function classifyProcessFailure(err: unknown): string {
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    if (
      msg.includes('input') ||
      msg.includes('unsupported image') ||
      msg.includes('invalid') ||
      msg.includes('corrupt')
    ) {
      return 'decode_failed';
    }
  }
  return 'process_failed';
}
