import { LIBRARY_LINKCHECK_TIMEOUT_MS } from './library-linkcheck.constants';

export type LibraryUrlFetch = (
  input: string,
  init?: RequestInit & { signal?: AbortSignal },
) => Promise<Response>;

function isSuccessStatus(status: number): boolean {
  return status >= 200 && status < 400;
}

/**
 * HEAD first, GET fallback on 405. Network errors and non-success statuses → unreachable.
 */
export async function probeLibraryUrl(
  url: string,
  options: {
    timeoutMs?: number;
    fetchFn?: LibraryUrlFetch;
  } = {},
): Promise<boolean> {
  const timeoutMs = options.timeoutMs ?? LIBRARY_LINKCHECK_TIMEOUT_MS;
  const fetchFn = options.fetchFn ?? fetch;

  for (const method of ['HEAD', 'GET'] as const) {
    try {
      const response = await fetchFn(url, {
        method,
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (isSuccessStatus(response.status)) {
        return true;
      }
      if (method === 'HEAD' && response.status === 405) {
        continue;
      }
      return false;
    } catch {
      if (method === 'GET') {
        return false;
      }
    }
  }

  return false;
}
