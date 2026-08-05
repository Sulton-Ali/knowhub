/**
 * Presigned PUT and Redis idempotency cache TTL (seconds).
 * Docs do not pin a number — 15 minutes covers slow mobile uploads.
 */
export const MEDIA_UPLOAD_PRESIGN_EXPIRY_SECONDS = 900;

/** Redis key prefix for upload-intent idempotency (`userId` + `Idempotency-Key`). */
export const MEDIA_UPLOAD_IDEMPOTENCY_REDIS_PREFIX = 'kh:idempotency:media:';

/** Stored while the winner creates the row and presigns — not a final response. */
export const MEDIA_UPLOAD_IDEMPOTENCY_PENDING_MARKER = JSON.stringify({ status: 'pending' });

/** How long losers poll Redis for the winner's final upload-intent body. */
export const MEDIA_UPLOAD_IDEMPOTENCY_WAIT_TIMEOUT_MS = 30_000;

export const MEDIA_UPLOAD_IDEMPOTENCY_POLL_INTERVAL_MS = 50;

export const STORAGE_PORT = Symbol('STORAGE_PORT');
