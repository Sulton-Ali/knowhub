import { WEB_URL } from '../config';

/**
 * The public verify-by-code URL a certificate holder can share
 * (`docs/03-ARCHITECTURE.md` § 5 — `https://knowhub.app/verify/{code}`, the same
 * destination `web/`'s `certificate-verify.component.ts` serves at `/verify/:code`).
 */
export function buildVerifyUrl(code: string): string {
  return `${WEB_URL}/verify/${encodeURIComponent(code)}`;
}

/** Loopback / private dev-range hosts a local MinIO (`docker compose`, § API URL's
 * `EXPO_PUBLIC_API_URL` pattern) runs on over plain `http://` — never a real deployment's
 * MinIO, which is always behind `https://` (Caddy, `docs/07-DEVOPS.md`). */
const DEV_HTTP_HOST = /^(localhost|127\.0\.0\.1|10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2})$/i;

/**
 * Defense-in-depth guard before handing any URL to `Linking.openURL` — the certificate
 * download flow (`../api/profile.ts`'s `useCertificateDownload`) only ever resolves a
 * signed MinIO URL from a same-origin API redirect, so this should never see anything
 * else, but a disallowed scheme (`javascript:`, `file:`, …) is never opened regardless of
 * where the string came from.
 *
 * `https://` is always allowed. `http://` (review MINOR 4) is allowed ONLY for a
 * loopback/private-range host — a real MinIO in production is always `https://`, so a
 * plain `http://` URL claiming to be one is either a local dev setup (fine) or something
 * that should never be trusted as "the certificate download" (not fine): accepting
 * arbitrary `http://` unconditionally would let a MITM'd redirect target on the open
 * internet pass this guard. An invalid URL (fails to parse) is rejected outright.
 */
export function isHttpUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol === 'https:') {
    return true;
  }
  return parsed.protocol === 'http:' && DEV_HTTP_HOST.test(parsed.hostname);
}
