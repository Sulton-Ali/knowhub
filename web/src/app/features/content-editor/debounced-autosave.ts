export type DebouncedAutosave = {
  /** Queue a save after the debounce window; resets the timer on each call. */
  schedule: () => void;
  /** Cancel a pending save without running it. */
  cancel: () => void;
  /** Run immediately and cancel any pending timer. */
  flush: () => void;
};

export function createDebouncedAutosave(delayMs: number, run: () => void): DebouncedAutosave {
  let timer: ReturnType<typeof setTimeout> | undefined;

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
        run();
      }, delayMs);
    },
    cancel: clear,
    flush() {
      clear();
      run();
    },
  };
}
