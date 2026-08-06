import { describe, expect, it, vi } from 'vitest';

import { createDebouncedAutosave } from './debounced-autosave';

describe('createDebouncedAutosave', () => {
  it('debounces save calls until the window elapses', () => {
    vi.useFakeTimers();
    const run = vi.fn(async () => undefined);
    const autosave = createDebouncedAutosave(1000, run);

    autosave.schedule();
    autosave.schedule();
    expect(run).not.toHaveBeenCalled();

    vi.advanceTimersByTime(999);
    expect(run).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('flush runs immediately and cancels a pending timer', async () => {
    vi.useFakeTimers();
    const run = vi.fn(async () => undefined);
    const autosave = createDebouncedAutosave(1000, run);

    autosave.schedule();
    await autosave.flush();
    expect(run).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(2000);
    expect(run).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('flush awaits an in-flight run before starting another', async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let callCount = 0;
    const run = vi.fn(async () => {
      callCount += 1;
      if (callCount === 1) {
        await firstGate;
      }
    });
    const autosave = createDebouncedAutosave(20, run);

    autosave.schedule();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(run).toHaveBeenCalledTimes(1);

    const flushPromise = autosave.flush();
    releaseFirst();
    await flushPromise;
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('cancel prevents a scheduled save', () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const autosave = createDebouncedAutosave(500, run);

    autosave.schedule();
    autosave.cancel();
    vi.advanceTimersByTime(500);
    expect(run).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});
