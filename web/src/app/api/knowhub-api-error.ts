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
