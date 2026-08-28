/** Crockford base-32 — no `I`/`L`/`O`/`U` (`03-ARCHITECTURE.md` § 5). */
export const CERTIFICATE_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export const CERTIFICATE_CODE_LENGTH = 12;

/** Bounded retries on a `certificates_code_unique` collision — astronomically rare
 * (12 chars from a 32-symbol alphabet), so a small bound is generous, not a guess. */
export const CERTIFICATE_CODE_MAX_GENERATION_ATTEMPTS = 5;

/** Redis key prefix for `POST /certificates` idempotency (`userId` + `Idempotency-Key`),
 * same shape as `media.constants.ts`'s `MEDIA_UPLOAD_IDEMPOTENCY_REDIS_PREFIX`. */
export const CERTIFICATE_ISSUE_IDEMPOTENCY_REDIS_PREFIX = 'kh:idempotency:certificates:';

/** Stored while the winner inserts the row — not a final response. */
export const CERTIFICATE_ISSUE_IDEMPOTENCY_PENDING_MARKER = JSON.stringify({ status: 'pending' });

/** TTL for both the pending marker and the final cached response. Docs do not pin a
 * number for this cache; 15 minutes matches `MEDIA_UPLOAD_PRESIGN_EXPIRY_SECONDS`, the
 * one other endpoint with the same Redis-idempotency shape. */
export const CERTIFICATE_ISSUE_IDEMPOTENCY_TTL_SECONDS = 900;

/** How long losers poll Redis for the winner's final response. */
export const CERTIFICATE_ISSUE_IDEMPOTENCY_WAIT_TIMEOUT_MS = 30_000;

export const CERTIFICATE_ISSUE_IDEMPOTENCY_POLL_INTERVAL_MS = 50;

/** 5-minute signed download URL (docs/05-API.md § Certificates). */
export const CERTIFICATE_DOWNLOAD_URL_EXPIRY_SECONDS = 300;
