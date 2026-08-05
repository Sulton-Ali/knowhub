import { describe, expect, it, vi } from 'vitest';

import {
  mediaImageSrc,
  uploadImageAndWaitReady,
  type ImageUploadDeps,
} from './image-upload-orchestrator';

function baseDeps(overrides: Partial<ImageUploadDeps> = {}): ImageUploadDeps {
  return {
    createIntent: vi.fn(async () => ({
      mediaId: 'media-1',
      uploadUrl: 'https://minio/upload',
      expiresIn: 600,
    })),
    putBytes: vi.fn(async () => undefined),
    complete: vi.fn(async () => undefined),
    getStatus: vi.fn(async () => ({
      mediaId: 'media-1',
      status: 'ready' as const,
      width: 100,
      height: 100,
      blurhash: null,
      variants: [],
    })),
    pollIntervalMs: 1,
    maxAttempts: 3,
    sleep: vi.fn(async () => undefined),
    newIdempotencyKey: () => '0192-idem-key',
    ...overrides,
  };
}

describe('uploadImageAndWaitReady', () => {
  it('runs intent → PUT → complete → poll and returns site-relative src', async () => {
    const deps = baseDeps();
    const file = { size: 1024, type: 'image/png' };

    const result = await uploadImageAndWaitReady(deps, file, new Blob(['x']));

    expect(deps.createIntent).toHaveBeenCalledWith('0192-idem-key', {
      mimeType: 'image/png',
      byteSize: 1024,
    });
    expect(deps.putBytes).toHaveBeenCalled();
    expect(deps.complete).toHaveBeenCalledWith('media-1');
    expect(result).toEqual({ mediaId: 'media-1', src: mediaImageSrc('media-1') });
  });

  it('throws when media processing fails', async () => {
    const deps = baseDeps({
      getStatus: vi.fn(async () => ({
        mediaId: 'media-1',
        status: 'failed' as const,
        width: null,
        height: null,
        blurhash: null,
        variants: [],
      })),
    });

    await expect(
      uploadImageAndWaitReady(deps, { size: 10, type: 'image/jpeg' }, new Blob(['x'])),
    ).rejects.toThrow('MEDIA_PROCESS_FAILED');
  });
});
