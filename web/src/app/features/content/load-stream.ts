import { catchError, type Observable, of } from 'rxjs';

import { knowhubApiErrorCode } from '../../api/knowhub-api-error';

/**
 * Catches HTTP/Zod failures inside `switchMap` so route/locale pipelines stay subscribed.
 * Emits `null` on failure after invoking `onError` with the API error code.
 */
export function recoverLoadError<T>(
  request$: Observable<T>,
  onError: (code: string) => void,
): Observable<T | null> {
  return request$.pipe(
    catchError((err) => {
      onError(knowhubApiErrorCode(err));
      return of(null);
    }),
  );
}
