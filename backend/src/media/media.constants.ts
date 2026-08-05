/**
 * Presigned PUT and Redis idempotency cache TTL (seconds).
 * Docs do not pin a number — 15 minutes covers slow mobile uploads.
 */
export const MEDIA_UPLOAD_PRESIGN_EXPIRY_SECONDS = 900;

/** Redis key prefix for upload-intent idempotency (`userId` + `Idempotency-Key`). */
export const MEDIA_UPLOAD_IDEMPOTENCY_REDIS_PREFIX = 'kh:idempotency:media:';

export const STORAGE_PORT = Symbol('STORAGE_PORT');
