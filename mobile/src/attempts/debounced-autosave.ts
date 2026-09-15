/**
 * Ported from `web/src/app/features/content-editor/debounced-autosave.ts` — pure, no
 * Angular dependency. Used by `answer-save-queue.ts` to settle a `short_answer` draft
 * `TEXT_AUTOSAVE_DELAY_MS` after the student stops typing, mirroring the web paper.
 */
export type DebouncedAutosave = {
  /** Queue a save after the debounce window; resets the timer on each call. */
  schedule: () => void;
  /** Cancel a pending save without running it. */
  cancel: () => void;
  /** Run immediately and cancel any pending timer; awaits any in-flight run. */
  flush: () => Promise<void>;
};

export function createDebouncedAutosave(
  delayMs: number,
  run: () => Promise<void>,
): DebouncedAutosave {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: Promise<void> | undefined;

  const execute = (): Promise<void> => {
    const pending = run().finally(() => {
      if (inFlight === pending) {
        inFlight = undefined;
      }
    });
    inFlight = pending;
    return pending;
  };

  const clear = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  return {
    schedule() {
      clear();
      timer = setTimeout(() => {
        timer = undefined;
        void execute();
      }, delayMs);
    },
    cancel: clear,
    async flush() {
      clear();
      if (inFlight !== undefined) {
        await inFlight;
      }
      await execute();
    },
  };
}
