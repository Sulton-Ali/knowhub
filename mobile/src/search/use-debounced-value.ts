import { useEffect, useState } from 'react';

/**
 * Debounces `value`: only settles to the latest value once it has stopped changing for
 * `delayMs`. Used by the Search tab's text input so typing doesn't fire a
 * `GET /search` request per keystroke (docs/05-API.md § Rate limits: `GET /search` is
 * rate-limited to 30/min).
 */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}
