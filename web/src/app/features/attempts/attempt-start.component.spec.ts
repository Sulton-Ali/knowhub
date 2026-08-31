import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { translations } from '@knowhub/i18n';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { AttemptsApiService } from '../../api/attempts-api.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { AttemptStartComponent } from './attempt-start.component';

const TEST_ID = '0192b2e0-0000-7000-8000-0000000000b1';
const ATTEMPT_ID = '0192b2e0-0000-7000-8000-0000000000a1';

async function setup(options: {
  testId?: string;
  start: AttemptsApiService['start'];
  navigate?: ReturnType<typeof vi.fn>;
}) {
  const navigate = options.navigate ?? vi.fn(async () => true);
  await TestBed.configureTestingModule({
    imports: [AttemptStartComponent],
    providers: [
      provideZonelessChangeDetection(),
      ...provideKnowhubI18n(),
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: { paramMap: convertToParamMap({ testId: options.testId ?? TEST_ID }) },
        },
      },
      {
        provide: Router,
        useValue: { navigate, url: `/tests/${options.testId ?? TEST_ID}/attempt` },
      },
      { provide: AttemptsApiService, useValue: { start: options.start } },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(AttemptStartComponent);
  fixture.detectChanges();
  return { fixture, navigate };
}

describe('AttemptStartComponent', () => {
  it('starts an attempt and replaces the URL with the take screen', async () => {
    const start = vi.fn(() =>
      of({ attemptId: ATTEMPT_ID }),
    ) as unknown as AttemptsApiService['start'];
    const { navigate } = await setup({ start });

    await vi.waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(start).toHaveBeenCalledWith(TEST_ID, 'uz');
    // `replaceUrl` keeps a refresh on the `GET` resume path instead of re-POSTing a start.
    expect(navigate).toHaveBeenCalledWith(['/attempts', ATTEMPT_ID], { replaceUrl: true });
  });

  it('shows the API error code and never navigates when start is refused', async () => {
    const start = vi.fn(() =>
      throwError(
        () =>
          new HttpErrorResponse({
            status: 409,
            error: { error: { code: 'ATTEMPT_ALREADY_ACTIVE' } },
          }),
      ),
    ) as unknown as AttemptsApiService['start'];
    const { fixture, navigate } = await setup({ start });

    await vi.waitFor(() =>
      expect(fixture.componentInstance.errorCode()).toBe('ATTEMPT_ALREADY_ACTIVE'),
    );
    expect(fixture.componentInstance.errorMessageKey()).toBe('errors.ATTEMPT_ALREADY_ACTIVE');
    expect(navigate).not.toHaveBeenCalled();

    fixture.detectChanges();
    // A translated string, never the raw code and never a server sentence.
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain(translations.uz.errors.ATTEMPT_ALREADY_ACTIVE);
    expect(text).not.toContain('ATTEMPT_ALREADY_ACTIVE');
  });

  it('redirects to sign-in, not the error box, when the API says 401 UNAUTHENTICATED', async () => {
    const start = vi.fn(() =>
      throwError(
        () =>
          new HttpErrorResponse({
            status: 401,
            error: { error: { code: 'UNAUTHENTICATED' } },
          }),
      ),
    ) as unknown as AttemptsApiService['start'];
    const { fixture, navigate } = await setup({ start });

    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(['/auth/sign-in'], {
        queryParams: { returnUrl: `/tests/${TEST_ID}/attempt` },
      }),
    );
    expect(fixture.componentInstance.errorCode()).toBeNull();
  });

  it('does not call the API without a test id', async () => {
    const start = vi.fn() as unknown as AttemptsApiService['start'];
    const { fixture } = await setup({ testId: '', start });

    expect(start).not.toHaveBeenCalled();
    expect(fixture.componentInstance.errorCode()).toBe('NOT_FOUND');
  });
});
