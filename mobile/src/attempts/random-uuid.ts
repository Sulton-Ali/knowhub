/**
 * RFC 4122 v4 UUID, generated without a native `crypto.randomUUID`/`getRandomValues`.
 *
 * Neither Hermes nor any dependency already in `mobile/package.json` exposes the Web
 * Crypto API in this app (checked — no `expo-crypto`, no `react-native-get-random-values`
 * in the tree, and AGENTS.md hard rule 9 forbids adding one without owner approval just
 * for this). `Math.random()` is not cryptographically strong, but nothing here needs it
 * to be: the only consumer is `submit-idempotency-key.ts`'s `Idempotency-Key` header
 * (`docs/05-API.md` § Assessment — taking a test), a replay-dedupe token the server only
 * checks for `uuid` shape and never treats as a secret.
 */
export function randomUuidV4(): string {
  const bytes = new Array<number>(16);
  for (let i = 0; i < 16; i += 1) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  // Version 4: top nibble of byte 6 is 0100.
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  // Variant 10xx: top two bits of byte 8.
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;

  const hex = bytes.map((byte) => byte.toString(16).padStart(2, '0'));
  return [
    hex.slice(0, 4).join(''),
    hex.slice(4, 6).join(''),
    hex.slice(6, 8).join(''),
    hex.slice(8, 10).join(''),
    hex.slice(10, 16).join(''),
  ].join('-');
}
