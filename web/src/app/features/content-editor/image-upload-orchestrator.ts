import type {
  MediaAssetResponse,
  UploadIntentRequest,
  UploadIntentResponse,
} from '@knowhub/contracts';

export type ImageUploadDeps = {
  createIntent: (
    idempotencyKey: string,
    body: UploadIntentRequest,
  ) => Promise<UploadIntentResponse>;
  putBytes: (uploadUrl: string, file: Blob, mimeType: string) => Promise<void>;
  complete: (mediaId: string) => Promise<void>;
  getStatus: (mediaId: string) => Promise<MediaAssetResponse>;
  pollIntervalMs: number;
  maxAttempts: number;
  sleep: (ms: number) => Promise<void>;
  newIdempotencyKey: () => string;
};

export type ImageUploadResult = {
  mediaId: string;
  /** Site-relative src accepted by ADR-005 `isSafeHttpUrl` for relative paths. */
  src: string;
};

export function mediaImageSrc(mediaId: string): string {
  return `/media/${mediaId}`;
}

export async function uploadImageAndWaitReady(
  deps: ImageUploadDeps,
  file: Pick<File, 'size' | 'type'>,
  blob: Blob,
): Promise<ImageUploadResult> {
  const idempotencyKey = deps.newIdempotencyKey();
  const intent = await deps.createIntent(idempotencyKey, {
    mimeType: file.type as UploadIntentRequest['mimeType'],
    byteSize: file.size,
  });

  await deps.putBytes(intent.uploadUrl, blob, file.type);
  await deps.complete(intent.mediaId);

  for (let attempt = 0; attempt < deps.maxAttempts; attempt += 1) {
    const asset = await deps.getStatus(intent.mediaId);
    if (asset.status === 'ready') {
      return { mediaId: intent.mediaId, src: mediaImageSrc(intent.mediaId) };
    }
    if (asset.status === 'failed') {
      throw new Error('MEDIA_PROCESS_FAILED');
    }
    await deps.sleep(deps.pollIntervalMs);
  }

  throw new Error('MEDIA_NOT_READY');
}
