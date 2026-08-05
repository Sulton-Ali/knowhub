import { HttpErrorResponse } from '@angular/common/http';
import { describe, expect, it, vi } from 'vitest';
import { combineLatest, of, Subject, switchMap, throwError } from 'rxjs';

import { recoverLoadError } from './load-stream';

describe('recoverLoadError', () => {
  it('emits null on failure without completing the outer stream', () => {
    const slug$ = new Subject<string>();
    const onError = vi.fn<(code: string) => void>();
    const fetch = vi.fn((slug: string) =>
      slug === 'bad'
        ? throwError(
            () => new HttpErrorResponse({ status: 404, error: { error: { code: 'NOT_FOUND' } } }),
          )
        : of(`data:${slug}`),
    );
    const emissions: (string | null)[] = [];

    combineLatest([slug$])
      .pipe(switchMap(([slug]) => recoverLoadError(fetch(slug), onError)))
      .subscribe((value) => emissions.push(value));

    slug$.next('bad');
    slug$.next('good');

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith('NOT_FOUND');
    expect(emissions).toEqual([null, 'data:good']);
  });
});
