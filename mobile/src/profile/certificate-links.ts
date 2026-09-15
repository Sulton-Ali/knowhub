import { WEB_URL } from '../config';

/**
 * The public verify-by-code URL a certificate holder can share
 * (`docs/03-ARCHITECTURE.md` § 5 — `https://knowhub.app/verify/{code}`, the same
 * destination `web/`'s `certificate-verify.component.ts` serves at `/verify/:code`).
 */
export function buildVerifyUrl(code: string): string {
  return `${WEB_URL}/verify/${encodeURIComponent(code)}`;
}

/**
 * Defense-in-depth guard before handing any URL to `Linking.openURL` — the certificate
 * download flow (`../api/profile.ts`'s `useCertificateDownload`) only ever resolves a
 * signed MinIO URL from a same-origin API redirect, so this should never see anything
 * else, but a disallowed scheme (`javascript:`, `file:`, …) is never opened regardless of
 * where the string came from.
 */
export function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}
