import { randomBytes } from 'node:crypto';

import { CERTIFICATE_CODE_ALPHABET, CERTIFICATE_CODE_LENGTH } from './certificates.constants';

/**
 * Generates a 12-char Crockford base-32 certificate code from `crypto.randomBytes` —
 * never `Math.random`, never sequential (`03-ARCHITECTURE.md` § 5).
 *
 * `CERTIFICATE_CODE_ALPHABET` has exactly 32 symbols and 256 (one byte's range) is an
 * exact multiple of 32, so `byte % 32` is uniform over the alphabet with no modulo bias
 * — no rejection sampling needed, unlike an alphabet size that doesn't divide 256.
 */
export function generateCertificateCode(): string {
  const bytes = randomBytes(CERTIFICATE_CODE_LENGTH);
  let code = '';
  for (let i = 0; i < CERTIFICATE_CODE_LENGTH; i++) {
    const byte = bytes[i]!;
    code += CERTIFICATE_CODE_ALPHABET[byte % CERTIFICATE_CODE_ALPHABET.length]!;
  }
  return code;
}

/**
 * Folds Crockford confusables in a verify lookup BEFORE the (citext) database query:
 * `I`/`i`/`L`/`l` -> `1`, `O`/`o` -> `0` (docs/05-API.md § Certificates). `citext` alone
 * only buys case-insensitivity — this handles the letter/digit swap a person reading a
 * certificate aloud, or off a low-resolution print, is likely to make.
 *
 * A folded input containing `U`/`u` is invalid: the alphabet excludes `U` entirely, so no
 * real code can ever contain it post-fold. Returns `undefined` for that case — the
 * caller treats it as "not found" without touching the database at all.
 */
export function foldCertificateCodeInput(raw: string): string | undefined {
  const upper = raw.trim().toUpperCase();
  if (upper.length === 0 || upper.includes('U')) {
    return undefined;
  }
  return upper.replace(/[IL]/g, '1').replace(/O/g, '0');
}
