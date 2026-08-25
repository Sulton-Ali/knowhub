import { HttpErrorResponse } from '@angular/common/http';
import { computed, signal, type Signal } from '@angular/core';

import { knowhubApiErrorCode } from '../../api/knowhub-api-error';

/** The body of `PUT /attempts/{attemptId}/answers/{attemptQuestionId}`. */
export type AnswerDraft = {
  selectedOptionIds: string[];
  textAnswer: string | null;
};

/**
 * What the student is told about one answer. `saved` means the server acknowledged this
 * exact draft — never a hopeful guess. A draft that failed reads `failed` until the
 * student edits or retries it; it never decays into `saved`.
 */
export type AnswerSaveState = 'idle' | 'saving' | 'retrying' | 'saved' | 'failed';

/** Backoff between retries of a transient failure. The last entry repeats forever. */
export const ANSWER_RETRY_BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 15_000] as const;

/**
 * HTTP statuses worth retrying. `0` is what Angular reports for an offline or aborted
 * request — the whole point of this queue. Everything else in the 4xx range is the
 * server's considered verdict (`410` past the deadline, `409` no longer in progress,
 * `400` a malformed body); repeating it would only spin.
 */
function isRetryable(error: unknown): boolean {
  if (!(error instanceof HttpErrorResponse)) {
    return false;
  }
  const { status } = error;
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

type QueueEntry = {
  desired: AnswerDraft;
  /** Bumped on every edit. */
  revision: number;
  /** The revision the server has acknowledged; `0` until the first success. */
  savedRevision: number;
  /** Consecutive transient failures, indexing `ANSWER_RETRY_BACKOFF_MS`. */
  attempt: number;
};

export type AnswerSaveQueueOptions = {
  /** Performs one `PUT`. Rejecting with an `HttpErrorResponse` drives the retry decision. */
  save: (attemptQuestionId: string, draft: AnswerDraft) => Promise<void>;
  /** Injectable for tests; defaults to a real timer. */
  sleep?: (ms: number) => Promise<void>;
  /**
   * Called with the machine-readable `code` of every terminal (non-retryable) failure, so
   * the screen can react to the ones that end the paper — `ATTEMPT_DEADLINE_PASSED`,
   * `ATTEMPT_NOT_IN_PROGRESS`. The queue itself draws no conclusion from the code.
   */
  onFailure?: (code: string) => void;
};

/**
 * Offline-tolerant autosave for attempt answers.
 *
 * The endpoint is the store: there is no client-side draft cache and no server-side draft
 * concept. `PUT .../answers/{attemptQuestionId}` is an idempotent upsert keyed by the
 * attempt question — the same body sent twice lands on the same row and never appends a
 * second one (`docs/05-API.md` § Answer upsert). **Retrying is therefore safe by
 * construction**, including after a timeout where the client cannot know whether the first
 * request reached the server.
 *
 * One request is in flight at a time, and per question only the latest draft is ever sent:
 * an edit made while an older draft is in flight simply bumps the revision, and the older
 * success does not mark the newer draft saved.
 */
export class AnswerSaveQueue {
  private readonly entries = new Map<string, QueueEntry>();
  private readonly save: AnswerSaveQueueOptions['save'];
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly onFailure: (code: string) => void;

  private running = false;
  /** True while the pump is asleep between retries — quiescent, but not finished. */
  private parked = false;
  private wake: (() => void) | null = null;
  private settlers: Array<() => void> = [];

  private readonly stateMap = signal<Readonly<Record<string, AnswerSaveState>>>({});

  /** The machine-readable `code` of the last terminal failure; never a display sentence. */
  readonly failureCode = signal<string | null>(null);

  /** The worst state across the paper — what the save indicator shows. */
  readonly overallState: Signal<AnswerSaveState> = computed(() => {
    const states = Object.values(this.stateMap());
    if (states.includes('failed')) {
      return 'failed';
    }
    if (states.includes('retrying')) {
      return 'retrying';
    }
    if (states.includes('saving')) {
      return 'saving';
    }
    return states.includes('saved') ? 'saved' : 'idle';
  });

  constructor(options: AnswerSaveQueueOptions) {
    this.save = options.save;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.onFailure = options.onFailure ?? ((): void => undefined);
  }

  /** The state to show next to one question. */
  stateOf(attemptQuestionId: string): AnswerSaveState {
    return this.stateMap()[attemptQuestionId] ?? 'idle';
  }

  /** True while any answer's latest draft is not acknowledged by the server. */
  hasUnsaved(): boolean {
    for (const entry of this.entries.values()) {
      if (entry.revision !== entry.savedRevision) {
        return true;
      }
    }
    return false;
  }

  /** Records the latest draft for one question and starts (or wakes) the pump. */
  enqueue(attemptQuestionId: string, draft: AnswerDraft): void {
    const existing = this.entries.get(attemptQuestionId);
    if (existing) {
      existing.desired = draft;
      existing.revision += 1;
      existing.attempt = 0;
    } else {
      this.entries.set(attemptQuestionId, {
        desired: draft,
        revision: 1,
        savedRevision: 0,
        attempt: 0,
      });
    }
    // An edit clears a previous terminal failure for this question so it is retried.
    this.setState(attemptQuestionId, 'saving');
    this.wakeUp();
    void this.pump();
  }

  /** Drops the backoff wait and re-queues every failed answer — the student's Retry, and the `online` event. */
  retryNow(): void {
    for (const [id, entry] of this.entries) {
      if (entry.revision !== entry.savedRevision) {
        entry.attempt = 0;
        this.setState(id, 'saving');
      }
    }
    this.failureCode.set(null);
    this.wakeUp();
    void this.pump();
  }

  /**
   * Resolves once the queue is quiescent: everything saved, what remains failed
   * terminally, or a retry is parked in its backoff wait. It deliberately does NOT wait
   * for a retry loop to succeed — offline, that loop never ends, and a submit button that
   * awaits it would hang forever. Callers must still check `hasUnsaved()`.
   */
  settle(): Promise<void> {
    if (this.parked || (!this.running && this.nextDirty() === null)) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.settlers.push(resolve);
      void this.pump();
    });
  }

  private setState(attemptQuestionId: string, state: AnswerSaveState): void {
    this.stateMap.update((current) => ({ ...current, [attemptQuestionId]: state }));
  }

  private nextDirty(): [string, QueueEntry] | null {
    const states = this.stateMap();
    for (const [id, entry] of this.entries) {
      if (entry.revision !== entry.savedRevision && states[id] !== 'failed') {
        return [id, entry];
      }
    }
    return null;
  }

  private async pump(): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;
    try {
      for (;;) {
        const next = this.nextDirty();
        if (next === null) {
          break;
        }
        const [id, entry] = next;
        const revision = entry.revision;
        this.setState(id, 'saving');
        try {
          await this.save(id, entry.desired);
          entry.attempt = 0;
          if (entry.revision === revision) {
            entry.savedRevision = revision;
            this.setState(id, 'saved');
          }
          // Otherwise the student edited while this draft was in flight: leave the entry
          // dirty so the loop sends the newer draft rather than claiming it saved.
        } catch (error) {
          if (!isRetryable(error)) {
            const code = knowhubApiErrorCode(error);
            this.setState(id, 'failed');
            this.failureCode.set(code);
            this.onFailure(code);
            continue;
          }
          this.setState(id, 'retrying');
          const delay =
            ANSWER_RETRY_BACKOFF_MS[Math.min(entry.attempt, ANSWER_RETRY_BACKOFF_MS.length - 1)]!;
          entry.attempt += 1;
          // Parked: nothing more will happen until the timer or a wake-up, so anyone
          // waiting on `settle()` gets their answer now rather than never.
          this.parked = true;
          this.releaseSettlers();
          await this.sleepUntilWoken(delay);
          this.parked = false;
        }
      }
    } finally {
      this.running = false;
      this.releaseSettlers();
    }
  }

  private releaseSettlers(): void {
    const settlers = this.settlers;
    this.settlers = [];
    for (const resolve of settlers) {
      resolve();
    }
  }

  private sleepUntilWoken(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      let settled = false;
      const finish = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        this.wake = null;
        resolve();
      };
      this.wake = finish;
      void this.sleep(ms).then(finish);
    });
  }

  private wakeUp(): void {
    // Cleared before waking so a `settle()` that follows a `retryNow()` waits for the
    // retry it just triggered instead of resolving against the parked state.
    this.parked = false;
    this.wake?.();
  }
}
