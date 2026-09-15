import { renderHook, waitFor } from '@testing-library/react-native';

import { useDebouncedValue } from './use-debounced-value';

// Real timers throughout: mixing Jest's fake timers with RNTL's `act`/`renderHook` (which
// schedules its own passive-effect flushes) was unreliable in practice here — the
// debounce's `setTimeout` callback never fired even after advancing past its delay.
// A real, short wait polled for by `waitFor` is simpler and just as reliable, and 300ms
// is negligible for a unit test.

describe('useDebouncedValue', () => {
  it('returns the initial value immediately, before the delay elapses', async () => {
    const { result } = await renderHook(
      ({ value }: { value: string }) => useDebouncedValue(value, 300),
      { initialProps: { value: 'a' } },
    );

    expect(result.current).toBe('a');
  });

  it('collapses intermediate updates and only settles to the latest value after the delay', async () => {
    const { result, rerender } = await renderHook(
      ({ value }: { value: string }) => useDebouncedValue(value, 300),
      { initialProps: { value: 'a' } },
    );

    await rerender({ value: 'ab' });
    await new Promise((resolve) => setTimeout(resolve, 200));
    // 'ab' never got a full 300ms before 'abc' below resets the timer.
    await rerender({ value: 'abc' });

    expect(result.current).toBe('a');
    await waitFor(() => expect(result.current).toBe('abc'));
  });
});
