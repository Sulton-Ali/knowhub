import {
  apiErrorEnvelopeSchema,
  attemptResumeResponseSchema,
  attemptReviewResponseSchema,
  attemptStartResponseSchema,
  attemptSubmitResponseSchema,
  putAnswerRequestSchema,
  type AttemptResumeResponse,
  type AttemptReviewResponse,
  type AttemptStartResponse,
  type AttemptSubmitResponse,
  type PutAnswerRequest,
} from '@knowhub/contracts';
import type { I18nLocale } from '@knowhub/i18n';
import {
  useMutation,
  useQuery,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';
import { useRef, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import type { ZodType } from 'zod';

import { apiFetch } from './http';
import {
  AnswerSaveQueue,
  type AnswerDraft,
  type AnswerSaveQueueSnapshot,
  type AnswerSaveState,
} from '../attempts/answer-save-queue';
import { AttemptsApiError } from '../attempts/attempts-api-error';
import { getSubmitIdempotencyKey } from '../attempts/submit-idempotency-key';
import { SUPPORTED_LOCALES } from '../i18n-locales';

/**
 * Authenticated attempts calls (docs/05-API.md § Assessment — taking a test; ADR-007).
 * Every response is parsed with the contract schema from `@knowhub/contracts`; this
 * module declares no shape of its own. `attemptStartResponseSchema` and
 * `attemptResumeResponseSchema` are `z.strictObject` all the way down, so a body that
 * ever carried `isCorrect`, an answer key or an `explanation` fails the parse here rather
 * than reaching a screen — see `paper-secrecy.test.ts`.
 *
 * **No `useTest(id)` in this module, on purpose.** `docs/05-API.md` § Assessment —
 * authoring states plainly: "there is no separate `GET /tests/{id}`" — the only
 * pool-and-translations detail read for a test is `PUT /tests/{id}/questions`
 * (`testAuthoringDetailResponseSchema`), and its `GET /tests` sibling
 * (`testAuthoringItemSchema`), are BOTH `teacher + owner`-only authoring reads (same doc,
 * § Assessment — authoring's auth column), not a public/student read. Neither
 * `attemptStartResponseSchema` nor `attemptResumeResponseSchema` carries a test's
 * `title`/`description`/`timeLimitSeconds`/`passScorePercent` either — a student never
 * receives `passScorePercent` from any endpoint at all; they learn only `passed` after
 * grading. A student reaching a test today (`web/`'s own `attempt-start.component.ts`
 * confirms this — it starts an attempt directly with no intro/detail screen of its own)
 * has no public read to hydrate an intro screen from before calling `POST
 * /tests/{testId}/attempts`. `app/tests/[id].tsx` renders only what its caller already
 * knows (an optional `title` route param) plus the Start action — this is a decomposition
 * gap flagged back to the owner (see the M5 handback report), not a client workaround for
 * a shape that does not exist.
 */

async function readJsonBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function extractErrorCode(body: unknown): string {
  const envelope = apiErrorEnvelopeSchema.safeParse(body);
  return envelope.success ? envelope.data.error.code : 'INTERNAL_ERROR';
}

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

/**
 * Every authenticated attempts call goes through here: bearer auth via `./http.ts`'s
 * `apiFetch`, an `AttemptsApiError` carrying the envelope's machine-readable `code`
 * (never a human sentence — AGENTS.md hard rule 8) plus the HTTP status, and a schema
 * parse before the caller ever sees the body.
 */
async function attemptsFetch<T>(
  path: string,
  schema: ZodType<T>,
  init: RequestInit = {},
): Promise<T> {
  let response: Response;
  try {
    response = await apiFetch(path, init);
  } catch {
    // No `Response` was ever received — offline, a timeout, a DNS failure. Reported as
    // status `0`, mirroring what `web/`'s Angular `HttpErrorResponse.status` reports for
    // the exact same case, so `AnswerSaveQueue`'s retry policy (`status === 0` is
    // retryable) behaves identically on both clients.
    throw new AttemptsApiError('INTERNAL_ERROR', 0);
  }
  const body = await readJsonBody(response);
  if (!response.ok) {
    throw new AttemptsApiError(extractErrorCode(body), response.status);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    // A 2xx body that doesn't match the contract — including one that smuggled in a
    // field `strictObject` forbids — is never handed to a screen (ADR-007).
    throw new AttemptsApiError('INTERNAL_ERROR', response.status);
  }
  return parsed.data;
}

/** Same as {@link attemptsFetch}, for the `204 No Content` answer-upsert response. */
async function attemptsFetchVoid(path: string, init: RequestInit = {}): Promise<void> {
  let response: Response;
  try {
    response = await apiFetch(path, init);
  } catch {
    throw new AttemptsApiError('INTERNAL_ERROR', 0);
  }
  if (!response.ok) {
    const body = await readJsonBody(response);
    throw new AttemptsApiError(extractErrorCode(body), response.status);
  }
}

/**
 * `POST /tests/{testId}/attempts`. The locale is sent as `Accept-Language` because the
 * server freezes each question's prompt in that locale at start; resume replays the
 * frozen text and never re-resolves it (same reasoning as `web/`'s
 * `AttemptsApiService.start`).
 */
export async function startAttempt(
  testId: string,
  locale: I18nLocale,
): Promise<AttemptStartResponse> {
  return attemptsFetch(
    `/v1/tests/${encodeURIComponent(testId)}/attempts`,
    attemptStartResponseSchema,
    { method: 'POST', headers: { ...JSON_HEADERS, 'Accept-Language': locale }, body: '{}' },
  );
}

/** `GET /attempts/{attemptId}` — resume; the identical frozen paper plus saved answers. */
export async function resumeAttempt(attemptId: string): Promise<AttemptResumeResponse> {
  return attemptsFetch(
    `/v1/attempts/${encodeURIComponent(attemptId)}`,
    attemptResumeResponseSchema,
  );
}

/**
 * `PUT /attempts/{attemptId}/answers/{attemptQuestionId}` — `204`.
 *
 * The write is an idempotent upsert keyed by `attemptQuestionId`: the same body sent
 * twice lands on the same row and never appends a second one (`docs/05-API.md` § Answer
 * upsert). That is what makes `AnswerSaveQueue`'s retry loop safe by construction.
 */
export async function saveAnswer(
  attemptId: string,
  attemptQuestionId: string,
  body: PutAnswerRequest,
): Promise<void> {
  const parsed = putAnswerRequestSchema.parse(body);
  await attemptsFetchVoid(
    `/v1/attempts/${encodeURIComponent(attemptId)}/answers/${encodeURIComponent(attemptQuestionId)}`,
    { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(parsed) },
  );
}

/** `POST /attempts/{attemptId}/submit` — `Idempotency-Key` is required and must be a
 * `uuid`. Callers pass the SAME key on every retry (`getSubmitIdempotencyKey`). */
export async function submitAttempt(
  attemptId: string,
  idempotencyKey: string,
): Promise<AttemptSubmitResponse> {
  return attemptsFetch(
    `/v1/attempts/${encodeURIComponent(attemptId)}/submit`,
    attemptSubmitResponseSchema,
    {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'Idempotency-Key': idempotencyKey },
      body: '{}',
    },
  );
}

/**
 * `GET /attempts/{attemptId}/review` — the per-question review of a GRADED attempt. This
 * is the only read (besides submit's own response) that legitimately carries
 * `correctAnswer`/`explanation`, and only because the server has already refused it for
 * an `in_progress` attempt (`409 ATTEMPT_NOT_GRADED`).
 */
export async function fetchAttemptReview(attemptId: string): Promise<AttemptReviewResponse> {
  return attemptsFetch(
    `/v1/attempts/${encodeURIComponent(attemptId)}/review`,
    attemptReviewResponseSchema,
  );
}

/** Active i18n locale — duplicated from `./public.ts` (not exported there, and that
 * file is outside this task's file scope) rather than widening the touched-file
 * boundary for a two-line resolver. Keep in sync by hand if `SUPPORTED_LOCALES` ever
 * changes shape. */
function useActiveLocale(): I18nLocale {
  const { i18n } = useTranslation();
  const resolved = i18n.resolvedLanguage;
  const match = SUPPORTED_LOCALES.find((locale) => locale === resolved);
  return match ?? 'uz';
}

/**
 * `POST /tests/{testId}/attempts` — a mutation, not a query: starting is a write with a
 * side effect (it consumes `max_attempts` and takes the one-active-attempt slot), so it
 * only ever fires from `app/tests/[id].tsx`'s Start button tap, never on mount/re-render.
 */
export function useStartAttempt(
  testId: string,
): UseMutationResult<AttemptStartResponse, AttemptsApiError, void> {
  const locale = useActiveLocale();
  return useMutation({
    mutationFn: () => startAttempt(testId, locale),
  });
}

/**
 * `GET /attempts/{attemptId}` — resume. The only load path for the paper, including the
 * first render right after start: `app/attempts/[id].tsx` navigates here and this
 * re-fetches, so an app restart (or a kill) mid-attempt rehydrates the identical frozen
 * paper from the server — nothing about it is held in client storage.
 */
export function useAttempt(
  attemptId: string | undefined,
): UseQueryResult<AttemptResumeResponse, AttemptsApiError> {
  return useQuery({
    queryKey: ['attempt', attemptId],
    queryFn: () => resumeAttempt(attemptId ?? ''),
    enabled: (attemptId ?? '').length > 0,
    retry: false,
  });
}

/** `GET /attempts/{attemptId}/review`. */
export function useAttemptReview(
  attemptId: string | undefined,
): UseQueryResult<AttemptReviewResponse, AttemptsApiError> {
  return useQuery({
    queryKey: ['attempt', attemptId, 'review'],
    queryFn: () => fetchAttemptReview(attemptId ?? ''),
    enabled: (attemptId ?? '').length > 0,
    retry: false,
  });
}

/**
 * `POST /attempts/{attemptId}/submit`. `getSubmitIdempotencyKey(attemptId)` mints the
 * key once and hands back the SAME one on every later call for this `attemptId` — so a
 * retry after a failed `mutate()` (network drop, timeout) replays the original key
 * rather than presenting itself as a second submit (`docs/05-API.md`: precedence table
 * row 5 vs. a genuinely new submit).
 */
export function useSubmitAttempt(
  attemptId: string,
): UseMutationResult<AttemptSubmitResponse, AttemptsApiError, void> {
  return useMutation({
    mutationFn: () => submitAttempt(attemptId, getSubmitIdempotencyKey(attemptId)),
  });
}

export type UseAnswerSaveQueueResult = AnswerSaveQueueSnapshot & {
  stateOf: (attemptQuestionId: string) => AnswerSaveState;
  /** Records the latest draft for one question and (re)starts the save pump — the
   * "optimistic" half of autosave: the screen keeps its own `answers` state and updates
   * it synchronously on every tap/keystroke, independent of whether this save has landed
   * yet. Only the small state dot next to the question reflects network reality. */
  enqueue: (attemptQuestionId: string, draft: AnswerDraft) => void;
  retryNow: () => void;
  settle: () => Promise<void>;
  hasUnsaved: () => boolean;
};

/**
 * `PUT /attempts/{attemptId}/answers/{attemptQuestionId}`, queued through
 * `AnswerSaveQueue` (`../attempts/answer-save-queue.ts`) for offline-tolerant,
 * one-in-flight-per-question autosave with a saved/unsaved/retrying/failed indicator.
 *
 * `onTerminalFailure` is called with the machine-readable `code` of any non-retryable
 * failure — `app/attempts/[id].tsx` uses it to close the paper on
 * `ATTEMPT_DEADLINE_PASSED`/`ATTEMPT_NOT_IN_PROGRESS`, the same two codes `web/`'s
 * `TakeAttemptComponent` reacts to.
 *
 * One `AnswerSaveQueue` instance per `attemptId`, held in a ref so it survives
 * re-renders; a new `attemptId` (navigating to a different attempt) starts a fresh queue.
 */
export function useSaveAnswer(
  attemptId: string,
  onTerminalFailure?: (code: string) => void,
): UseAnswerSaveQueueResult {
  const failureHandlerRef = useRef(onTerminalFailure);
  failureHandlerRef.current = onTerminalFailure;

  const holderRef = useRef<{ attemptId: string; queue: AnswerSaveQueue } | null>(null);
  if (holderRef.current === null || holderRef.current.attemptId !== attemptId) {
    holderRef.current = {
      attemptId,
      queue: new AnswerSaveQueue({
        save: (attemptQuestionId, draft) => saveAnswer(attemptId, attemptQuestionId, draft),
        onFailure: (code) => failureHandlerRef.current?.(code),
      }),
    };
  }
  const queue = holderRef.current.queue;

  const snapshot = useSyncExternalStore(queue.subscribe, queue.getSnapshot, queue.getSnapshot);

  return {
    ...snapshot,
    stateOf: (id) => queue.stateOf(id),
    enqueue: (id, draft) => queue.enqueue(id, draft),
    retryNow: () => queue.retryNow(),
    settle: () => queue.settle(),
    hasUnsaved: () => queue.hasUnsaved(),
  };
}

export { AttemptsApiError } from '../attempts/attempts-api-error';
export type { AnswerDraft, AnswerSaveState } from '../attempts/answer-save-queue';
