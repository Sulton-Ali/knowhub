import { randomUuidV4 } from './random-uuid';

/**
 * `POST /attempts/{attemptId}/submit` requires an `Idempotency-Key` header, validated as
 * a `uuid` (`docs/05-API.md` § Assessment — taking a test). One key per attempt, minted
 * once and reused on every retry of that same attempt's submit — a network failure must
 * not present itself as a second submit with a fresh key, the same discipline
 * `web/src/app/features/attempts/take-attempt.component.ts`'s `submitKey` field applies
 * (there, a component field; here, a small in-memory module store so `useSubmitAttempt`
 * gets the same key back across re-renders and remounts of the same screen instance).
 *
 * In-memory only, not `expo-secure-store` — task M5's own wording ("persisted in
 * memory/secure store") allows either, and the endpoint's replay safety is already
 * STRUCTURAL, not keyed off this header at all (`docs/05-API.md`: "This endpoint stores
 * no idempotency record at all" — the header is required and validated, then discarded
 * server-side). Losing the key on an app kill is therefore harmless: the next submit call
 * mints a new one, and the precedence table's row 2 (`submitted` → original result, `200`)
 * or row 4/5 grading guard covers the retry either way. Secure storage would protect a
 * secret; this is not one.
 */
const keysByAttemptId = new Map<string, string>();

/** Returns the same key for a given `attemptId` across calls; mints one on first ask. */
export function getSubmitIdempotencyKey(attemptId: string): string {
  const existing = keysByAttemptId.get(attemptId);
  if (existing !== undefined) {
    return existing;
  }
  const key = randomUuidV4();
  keysByAttemptId.set(attemptId, key);
  return key;
}

/** Test-only reset — production code never needs to forget a minted key. */
export function _resetSubmitIdempotencyKeysForTest(): void {
  keysByAttemptId.clear();
}
