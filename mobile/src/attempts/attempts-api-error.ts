/**
 * Error thrown by every authenticated attempts call in `mobile/src/api/attempts.ts`.
 *
 * Carries both the machine-readable `code` from the API's error envelope
 * (`docs/05-API.md` § Errors — AGENTS.md hard rule 8: never a human sentence, clients
 * translate `code`) AND the HTTP `status`, unlike `mobile/src/api/public.ts`'s
 * `KnowHubApiError` (public reads never needed `status` for anything). `status` is what
 * `answer-save-queue.ts`'s retry policy is keyed on — `0` for a network failure/timeout
 * (no `Response` was ever received, mirroring what Angular's `HttpErrorResponse.status`
 * reports for the same case on `web/`), `408`/`429`/`5xx` for a transient server failure,
 * everything else the server's considered verdict.
 */
export class AttemptsApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number) {
    super(`KnowHub attempts API error: ${code} (${status})`);
    this.name = 'AttemptsApiError';
    this.code = code;
    this.status = status;
  }
}
