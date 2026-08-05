import type { MediaVariantFormat, MediaVariantLabel } from '@knowhub/contracts';
import { MEDIA_VARIANT_FORMATS, MEDIA_VARIANT_LABELS } from '@knowhub/contracts';

/**
 * Presigned PUT and Redis idempotency cache TTL (seconds).
 * Docs do not pin a number — 15 minutes covers slow mobile uploads.
 */
export const MEDIA_UPLOAD_PRESIGN_EXPIRY_SECONDS = 900;

/** Longest edge (px) per variant label — never upscale (docs/03-ARCHITECTURE.md § Image upload). */
export const MEDIA_VARIANT_MAX_EDGE_PX: Record<MediaVariantLabel, number> = {
  thumb: 160,
  sm: 480,
  md: 960,
  lg: 1600,
};

export const MEDIA_VARIANT_LABELS_ORDER = MEDIA_VARIANT_LABELS;

export const MEDIA_VARIANT_FORMATS_ORDER = MEDIA_VARIANT_FORMATS;

/** Variant object keys: `objects/variants/{mediaId}/{label}.{format}`. */
export function mediaVariantObjectKey(
  mediaId: string,
  label: MediaVariantLabel,
  format: MediaVariantFormat,
): string {
  return `objects/variants/${mediaId}/${label}.${format}`;
}

/** Blurhash source — small decode, not full resolution. */
export const MEDIA_BLURHASH_MAX_EDGE_PX = 32;

/** Redis key prefix for upload-intent idempotency (`userId` + `Idempotency-Key`). */
export const MEDIA_UPLOAD_IDEMPOTENCY_REDIS_PREFIX = 'kh:idempotency:media:';

/** Stored while the winner creates the row and presigns — not a final response. */
export const MEDIA_UPLOAD_IDEMPOTENCY_PENDING_MARKER = JSON.stringify({ status: 'pending' });

/** How long losers poll Redis for the winner's final upload-intent body. */
export const MEDIA_UPLOAD_IDEMPOTENCY_WAIT_TIMEOUT_MS = 30_000;

export const MEDIA_UPLOAD_IDEMPOTENCY_POLL_INTERVAL_MS = 50;

export const STORAGE_PORT = Symbol('STORAGE_PORT');
