import { HttpErrorResponse } from '@angular/common/http';

/** Extract machine-readable `error.code` from the API envelope (docs/05-API.md § Errors). */
export function knowhubApiErrorCode(error: unknown): string {
  if (!(error instanceof HttpErrorResponse)) {
    return 'INTERNAL_ERROR';
  }
  const body = error.error as { error?: { code?: string } } | null;
  const code = body?.error?.code;
  return typeof code === 'string' && code.length > 0 ? code : 'INTERNAL_ERROR';
}

/**
 * Blob-aware variant of {@link knowhubApiErrorCode}, for requests made with
 * `responseType: 'blob'` (file downloads). Angular delivers the error body as a `Blob` in
 * that case, so `error.error.code` is never reachable synchronously — this reads the blob
 * as text and parses it as the same JSON envelope. A non-JSON or malformed blob falls back
 * to the generic code, same as the sync function does for a missing code. Reads via
 * `FileReader` rather than `Blob.text()`: both run in real browsers, but only `FileReader`
 * is implemented by jsdom, which this codebase's tests run under.
 */
export async function knowhubApiErrorCodeAsync(error: unknown): Promise<string> {
  if (!(error instanceof HttpErrorResponse) || !(error.error instanceof Blob)) {
    return knowhubApiErrorCode(error);
  }
  try {
    const text = await readBlobAsText(error.error);
    const body = JSON.parse(text) as { error?: { code?: string } };
    const code = body?.error?.code;
    return typeof code === 'string' && code.length > 0 ? code : 'INTERNAL_ERROR';
  } catch {
    return 'INTERNAL_ERROR';
  }
}

function readBlobAsText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('blob read failed'));
    reader.readAsText(blob);
  });
}
