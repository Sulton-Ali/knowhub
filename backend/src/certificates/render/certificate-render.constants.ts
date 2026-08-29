/** BullMQ queue for `certificate.render` (docs/06-ROADMAP.md Phase 6 T8,
 * docs/03-ARCHITECTURE.md § 5). One job per certificate — payload `{ certificateId }`. */
export const CERTIFICATE_RENDER_QUEUE = 'certificate.render';

export const CERTIFICATE_RENDER_JOB_NAME = 'render';

/**
 * Retries: attempts 5 + exponential backoff — the `media.process` precedent (this task's
 * own design note: "a render is user-facing-ish and idempotent"), not `scoring.rebuild`'s
 * lighter 3, because unlike scoring there is no nightly backstop for a render that a
 * student is actively waiting on — `CERTIFICATE_RENDER_SWEEP_*` below is the backstop for
 * a LOST enqueue, not a substitute for retrying a transient failure quickly.
 */
export const CERTIFICATE_RENDER_JOB_ATTEMPTS = 5;

export const CERTIFICATE_RENDER_JOB_BACKOFF_DELAY_MS = 2000;

/** Deterministic per-certificate object key — a re-render (job retry, or the catch-up
 * sweep racing an in-flight enqueue) overwrites the SAME MinIO object rather than
 * creating a new one, which is half of this task's idempotency mechanism (the other half
 * is `pdf_media_id already set` short-circuiting in `certificate-render.service.ts`). */
export function certificatePdfObjectKey(certificateId: string): string {
  return `certificates/${certificateId}.pdf`;
}

export const CERTIFICATE_PDF_CONTENT_TYPE = 'application/pdf';

/**
 * The public verification URL a certificate's embedded QR points at
 * (`docs/03-ARCHITECTURE.md` § 5: "embed a QR pointing at `https://knowhub.app/verify/
 * {code}`"). Hardcoded, not built from `WEB_BASE_URL` — the doc's own URL is a literal
 * production address, the same reasoning `auth/create-better-auth.ts` hardcodes
 * `.knowhub.app` for the session cookie domain: a PDF rendered by a local/staging worker
 * must still carry a QR that resolves for whoever scans the printed/downloaded
 * certificate later, which `WEB_BASE_URL` (`http://localhost:4200` in dev,
 * `infra/.env.example`) cannot promise.
 */
export const CERTIFICATE_VERIFY_URL_BASE = 'https://knowhub.app/verify';

export function certificateVerifyUrl(code: string): string {
  return `${CERTIFICATE_VERIFY_URL_BASE}/${code}`;
}

/** BullMQ queue for the catch-up sweep — worker-only, no API producer (nothing calls
 * `enqueueRender`'s equivalent for this queue from a request path; it only self-ticks). */
export const CERTIFICATE_RENDER_SWEEP_QUEUE = 'certificate.render-sweep';

export const CERTIFICATE_RENDER_SWEEP_JOB_NAME = 'sweep';

export const CERTIFICATE_RENDER_SWEEP_SCHEDULER_JOB_ID = 'certificate-render-sweep';

/**
 * Every 15 minutes (this task's own design note) — the backstop for a LOST `enqueueRender`
 * call (the try/catch around it in `certificates.service.ts` logs loudly and swallows,
 * never fails issuance; this sweep is what recovers from that). Far less frequent than
 * `attempts.sweep`'s one minute: a lost enqueue is rare (Redis being briefly unreachable
 * at the exact moment of issuance) where `attempts.sweep`'s one-minute cadence protects an
 * active lockout window, not merely a background catch-up.
 */
export const CERTIFICATE_RENDER_SWEEP_INTERVAL_MS = 15 * 60 * 1000;

/**
 * A certificate is swept only once it has been unrendered for at least this long — long
 * enough for a normal `enqueueRender` job (attempts 5, exponential backoff starting at
 * `CERTIFICATE_RENDER_JOB_BACKOFF_DELAY_MS`, worst case a little over a minute) to finish
 * or exhaust its own retries first. Sweeping immediately would race the direct enqueue on
 * every single issuance, not just the rare lost ones.
 */
export const CERTIFICATE_RENDER_SWEEP_MIN_AGE_MINUTES = 5;

/** Bounded batch per sweep tick — a PDF render + MinIO PUT per row is heavier than
 * `attempts.sweep`'s pure-SQL grading batch, so this stays well under
 * `ATTEMPTS_SWEEP_BATCH_SIZE` (200) on the same 8 GB VPS. */
export const CERTIFICATE_RENDER_SWEEP_BATCH_SIZE = 50;
