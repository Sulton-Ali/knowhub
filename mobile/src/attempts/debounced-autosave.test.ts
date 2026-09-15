import { createDebouncedAutosave } from './debounced-autosave';

describe('createDebouncedAutosave', () => {
  it('debounces save calls until the window elapses', () => {
    jest.useFakeTimers();
    const run = jest.fn(async () => undefined);
    const autosave = createDebouncedAutosave(1000, run);

    autosave.schedule();
    autosave.schedule();
    expect(run).not.toHaveBeenCalled();

    jest.advanceTimersByTime(999);
    expect(run).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });

  it('flush runs immediately and cancels a pending timer', async () => {
    jest.useFakeTimers();
    const run = jest.fn(async () => undefined);
    const autosave = createDebouncedAutosave(1000, run);

    autosave.schedule();
    await autosave.flush();
    expect(run).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(2000);
    expect(run).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });

  it('cancel prevents a scheduled save', () => {
    jest.useFakeTimers();
    const run = jest.fn();
    const autosave = createDebouncedAutosave(500, run);

    autosave.schedule();
    autosave.cancel();
    jest.advanceTimersByTime(500);
    expect(run).not.toHaveBeenCalled();
    jest.useRealTimers();
  });
});
