import { describe, expect, it } from 'vitest';

import {
  MEDIA_CLAIMED_MIME_TYPES,
  MEDIA_MAX_UPLOAD_BYTES,
  mediaAssetResponseSchema,
  mediaVariantSchema,
  uploadIntentRequestSchema,
  uploadIntentResponseSchema,
} from '../src/media.js';

describe('uploadIntentRequestSchema', () => {
  it('accepts every mimeType the worker can decode with sharp, at the size cap', () => {
    for (const mimeType of MEDIA_CLAIMED_MIME_TYPES) {
      const parsed = uploadIntentRequestSchema.safeParse({
        mimeType,
        byteSize: MEDIA_MAX_UPLOAD_BYTES,
      });
      expect(parsed.success).toBe(true);
    }
  });

  it('rejects a 16 MiB byteSize', () => {
    const parsed = uploadIntentRequestSchema.safeParse({
      mimeType: 'image/jpeg',
      byteSize: 16 * 1024 * 1024,
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects a non-image mimeType', () => {
    const parsed = uploadIntentRequestSchema.safeParse({
      mimeType: 'application/pdf',
      byteSize: 1024,
    });
    expect(parsed.success).toBe(false);
  });

  it('allows exactly the mime types the worker can decode with sharp — nothing more', () => {
    expect(MEDIA_CLAIMED_MIME_TYPES).toEqual([
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/avif',
    ]);
  });
});

describe('uploadIntentResponseSchema', () => {
  it('parses the shape returned by POST /media/upload-intent', () => {
    const parsed = uploadIntentResponseSchema.safeParse({
      mediaId: '0192-abc',
      uploadUrl: 'https://minio.local/objects/original/0192-abc',
      expiresIn: 900,
    });
    expect(parsed.success).toBe(true);
  });
});

describe('mediaVariantSchema', () => {
  it('parses a ready variant', () => {
    const parsed = mediaVariantSchema.safeParse({
      label: 'thumb',
      format: 'avif',
      objectKey: 'media/0192-abc/thumb.avif',
      width: 160,
      height: 160,
      byteSize: 4096,
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects an unknown label', () => {
    const parsed = mediaVariantSchema.safeParse({
      label: 'xl',
      format: 'avif',
      objectKey: 'media/0192-abc/xl.avif',
      width: 1600,
      height: 1600,
      byteSize: 40960,
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects an unknown format', () => {
    const parsed = mediaVariantSchema.safeParse({
      label: 'thumb',
      format: 'png',
      objectKey: 'media/0192-abc/thumb.png',
      width: 160,
      height: 160,
      byteSize: 4096,
    });
    expect(parsed.success).toBe(false);
  });
});

describe('mediaAssetResponseSchema', () => {
  it('parses a pending asset with no variants yet', () => {
    const parsed = mediaAssetResponseSchema.safeParse({
      mediaId: '0192-abc',
      status: 'pending',
      width: null,
      height: null,
      blurhash: null,
      variants: [],
    });
    expect(parsed.success).toBe(true);
  });

  it('parses a ready asset with variants', () => {
    const parsed = mediaAssetResponseSchema.safeParse({
      mediaId: '0192-abc',
      status: 'ready',
      width: 1600,
      height: 900,
      blurhash: 'LKO2?U%2Tw=w]~RBVZRi};RPxuwH',
      variants: [
        {
          label: 'thumb',
          format: 'avif',
          objectKey: 'media/0192-abc/thumb.avif',
          width: 160,
          height: 90,
          byteSize: 4096,
        },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects an undocumented status', () => {
    const parsed = mediaAssetResponseSchema.safeParse({
      mediaId: '0192-abc',
      status: 'processing',
      width: null,
      height: null,
      blurhash: null,
      variants: [],
    });
    expect(parsed.success).toBe(false);
  });
});
