/**
 * Countdown maths for an attempt. **Display only.**
 *
 * AGENTS.md hard rule 4: the client's clock is never the authority. `deadline_at` is
 * computed server-side at start and re-checked by the server on every write, so nothing
 * here may gate a request — these helpers exist so the number on screen matches the
 * number the server will enforce, not so the device can enforce it too. The paper stays
 * editable and submittable past zero; only the server's `410 ATTEMPT_DEADLINE_PASSED`
 * closes it (see `app/attempts/[id].tsx`).
 *
 * A student's device clock can be minutes — or years — off. `serverTime` is returned
 * alongside `deadlineAt` for exactly this reason (`docs/05-API.md` § Assessment — taking
 * a test): measure the offset once at load, then render every later tick through it.
 *
 * Ported from `web/src/app/features/attempts/attempt-clock.ts` — pure functions, no
 * Angular dependency, so the logic (and its tests) transfer verbatim.
 */

/**
 * Offset to add to a local timestamp to get the server's view of "now", in milliseconds.
 *
 * Positive when the device clock runs behind the server. Computed once per load, from the
 * `serverTime` of the same response that carried `deadlineAt` — recomputing it later would
 * smear the network round trip into the answer.
 *
 * An unparseable `serverTime` yields `0`: rendering against the raw device clock is a
 * worse number, but it is still only a number on screen, and the server still decides.
 */
export function attemptClockSkewMs(serverTime: string, clientNowMs: number): number {
  const server = Date.parse(serverTime);
  return Number.isNaN(server) ? 0 : server - clientNowMs;
}

/**
 * Milliseconds left before the deadline, clamped at zero.
 *
 * `null` for an untimed test (`deadlineAt === null`) and for an unparseable deadline —
 * both mean "show no countdown", never "time is up".
 */
export function attemptRemainingMs(
  deadlineAt: string | null,
  clientNowMs: number,
  skewMs: number,
): number | null {
  if (deadlineAt === null) {
    return null;
  }
  const deadline = Date.parse(deadlineAt);
  if (Number.isNaN(deadline)) {
    return null;
  }
  return Math.max(0, deadline - (clientNowMs + skewMs));
}

/**
 * `MM:SS`, or `H:MM:SS` past an hour. Rounds up, so the last whole second reads `00:01`
 * and `00:00` appears only once nothing is left.
 */
export function formatRemaining(remainingMs: number): string {
  const totalSeconds = Math.ceil(Math.max(0, remainingMs) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Below this many milliseconds remaining, the countdown chip turns red (task M5 spec). */
export const COUNTDOWN_DANGER_MS = 60_000;
