import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import type { AttemptResumeResponse } from '@knowhub/contracts';
import { translations } from '@knowhub/i18n';
import { EMPTY, Observable, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AttemptsApiService } from '../../api/attempts-api.service';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { TakeAttemptComponent } from './take-attempt.component';

const ATTEMPT_ID = '0192b2e0-0000-7000-8000-0000000000a1';
const TEST_ID = '0192b2e0-0000-7000-8000-0000000000b1';
const Q_SINGLE = '0192b2e0-0000-7000-8000-0000000000c1';
const Q_MULTI = '0192b2e0-0000-7000-8000-0000000000c2';
const Q_TEXT = '0192b2e0-0000-7000-8000-0000000000c3';
const OPT_A = '0192b2e0-0000-7000-8000-0000000000d1';
const OPT_B = '0192b2e0-0000-7000-8000-0000000000d2';
const OPT_C = '0192b2e0-0000-7000-8000-0000000000d3';

const SERVER_TIME = '2026-08-04T10:05:00.000Z';
const DEADLINE = '2026-08-04T10:30:00.000Z';
/** 25 minutes are left at `SERVER_TIME`. */
const REMAINING_AT_LOAD_MS = 25 * 60_000;

function resumeBody(overrides: Partial<AttemptResumeResponse> = {}): AttemptResumeResponse {
  return {
    attemptId: ATTEMPT_ID,
    testId: TEST_ID,
    attemptNo: 1,
    startedAt: '2026-08-04T10:00:00.000Z',
    deadlineAt: DEADLINE,
    serverTime: SERVER_TIME,
    pointsPossible: 3,
    questions: [
      {
        attemptQuestionId: Q_SINGLE,
        type: 'single_choice',
        sortOrder: 1,
        pointsPossible: 1,
        prompt: 'Capital of Uzbekistan?',
        translationFallback: false,
        options: [
          { id: OPT_A, text: 'Tashkent' },
          { id: OPT_B, text: 'Samarkand' },
        ],
      },
      {
        attemptQuestionId: Q_MULTI,
        type: 'multi_choice',
        sortOrder: 2,
        pointsPossible: 1,
        prompt: 'Which are cities?',
        translationFallback: false,
        options: [
          { id: OPT_B, text: 'Samarkand' },
          { id: OPT_C, text: 'Bukhara' },
        ],
      },
      {
        attemptQuestionId: Q_TEXT,
        type: 'short_answer',
        sortOrder: 3,
        pointsPossible: 1,
        prompt: 'Name a river.',
        translationFallback: false,
      },
    ],
    answers: [],
    ...overrides,
  };
}

function apiError(status: number, code: string): HttpErrorResponse {
  return new HttpErrorResponse({ status, error: { error: { code } } });
}

/** An `Observable` that rejects the way `HttpClient` does. */
function httpFailure(error: HttpErrorResponse): Observable<never> {
  return throwError(() => error);
}

type ApiStub = {
  resume?: ReturnType<typeof vi.fn>;
  saveAnswer?: ReturnType<typeof vi.fn>;
  submit?: ReturnType<typeof vi.fn>;
};

async function setup(api: ApiStub = {}, deviceNowMs?: number) {
  if (deviceNowMs !== undefined) {
    vi.useFakeTimers();
    vi.setSystemTime(deviceNowMs);
  }
  const navigate = vi.fn(async () => true);
  // Enough of `Router` for `RouterLink` to compute a real `href`, so the escape route out
  // of a closed attempt is asserted as rendered markup rather than as intent.
  const routerStub = {
    navigate,
    url: `/attempts/${ATTEMPT_ID}`,
    events: EMPTY,
    createUrlTree: (commands: unknown[]) => commands,
    serializeUrl: (commands: unknown[]) =>
      '/' +
      commands
        .map(String)
        .flatMap((part) => part.split('/'))
        .filter((part) => part.length > 0)
        .join('/'),
  };
  const stub = {
    resume: api.resume ?? vi.fn(() => of(resumeBody())),
    saveAnswer: api.saveAnswer ?? vi.fn(() => of(undefined)),
    submit: api.submit ?? vi.fn(() => of({ attemptId: ATTEMPT_ID })),
  };
  await TestBed.configureTestingModule({
    imports: [TakeAttemptComponent],
    providers: [
      provideZonelessChangeDetection(),
      ...provideKnowhubI18n(),
      {
        provide: ActivatedRoute,
        useValue: { paramMap: of(convertToParamMap({ attemptId: ATTEMPT_ID })) },
      },
      { provide: Router, useValue: routerStub },
      { provide: AttemptsApiService, useValue: stub },
    ],
  }).compileComponents();
  await TestBed.inject(ApplicationInitStatus).donePromise;
  const fixture = TestBed.createComponent(TakeAttemptComponent);
  fixture.detectChanges();
  return { fixture, component: fixture.componentInstance, navigate, ...stub };
}

afterEach(() => {
  vi.useRealTimers();
  TestBed.resetTestingModule();
});

describe('TakeAttemptComponent — clock', () => {
  it('shows the server-true remaining time on a device clock that is 12 minutes fast', async () => {
    const deviceNow = Date.parse(SERVER_TIME) + 12 * 60_000;
    const { component } = await setup({}, deviceNow);

    expect(component.remainingMs()).toBe(REMAINING_AT_LOAD_MS);
    expect(component.remainingLabel()).toBe('25:00');
    expect(component.timeUp()).toBe(false);
  });

  it('shows the server-true remaining time on a device clock that is a day slow', async () => {
    const deviceNow = Date.parse(SERVER_TIME) - 24 * 60 * 60_000;
    const { component } = await setup({}, deviceNow);

    expect(component.remainingMs()).toBe(REMAINING_AT_LOAD_MS);
    expect(component.remainingLabel()).toBe('25:00');
  });

  it('counts down and reaches zero without discarding the paper', async () => {
    const deviceNow = Date.parse(SERVER_TIME) + 12 * 60_000;
    const { component, fixture } = await setup({}, deviceNow);

    await vi.advanceTimersByTimeAsync(REMAINING_AT_LOAD_MS - 1_000);
    expect(component.remainingLabel()).toBe('00:01');
    expect(component.timeUp()).toBe(false);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(component.remainingMs()).toBe(0);
    expect(component.timeUp()).toBe(true);

    // The countdown decides nothing: the paper is still there and still submittable.
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('[data-testid="time-up"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="attempt-closed"]')).toBeNull();
    const submitButton = host.querySelector<HTMLButtonElement>('[data-testid="submit"]');
    expect(submitButton?.disabled).toBe(false);
    expect(component.currentQuestion()?.attemptQuestionId).toBe(Q_SINGLE);
  });

  it('shows no countdown for an untimed attempt', async () => {
    const resume = vi.fn(() => of(resumeBody({ deadlineAt: null })));
    const { component } = await setup({ resume });

    expect(component.remainingMs()).toBeNull();
    expect(component.remainingLabel()).toBeNull();
    expect(component.timeUp()).toBe(false);
  });
});

describe('TakeAttemptComponent — resume', () => {
  it('restores the identical paper and the saved answers', async () => {
    const resume = vi.fn(() =>
      of(
        resumeBody({
          answers: [
            { attemptQuestionId: Q_SINGLE, selectedOptionIds: [OPT_B], textAnswer: null },
            { attemptQuestionId: Q_TEXT, selectedOptionIds: [], textAnswer: 'Amu Darya' },
          ],
        }),
      ),
    );
    const deviceNow = Date.parse(SERVER_TIME) - 5 * 60_000;
    const { component, saveAnswer } = await setup({ resume }, deviceNow);

    expect(resume).toHaveBeenCalledWith(ATTEMPT_ID);
    expect(component.questions().map((q) => q.attemptQuestionId)).toEqual([
      Q_SINGLE,
      Q_MULTI,
      Q_TEXT,
    ]);
    expect(component.draftFor(component.questions()[0]!).selectedOptionIds).toEqual([OPT_B]);
    expect(component.draftFor(component.questions()[2]!).textAnswer).toBe('Amu Darya');
    expect(component.isAnswered(component.questions()[0]!)).toBe(true);
    expect(component.isAnswered(component.questions()[1]!)).toBe(false);
    // Restoring is a read: it must not write the restored answers back.
    expect(saveAnswer).not.toHaveBeenCalled();
    expect(component.remainingMs()).toBe(REMAINING_AT_LOAD_MS);
  });

  it('surfaces the error code when the attempt cannot be loaded', async () => {
    const resume = vi.fn(() => httpFailure(apiError(404, 'NOT_FOUND')));
    const { component } = await setup({ resume });

    expect(component.errorCode()).toBe('NOT_FOUND');
    expect(component.loading()).toBe(false);
    expect(component.attempt()).toBeNull();
  });

  it('redirects to sign-in, not the error box, on a 401 UNAUTHENTICATED resume', async () => {
    const resume = vi.fn(() => httpFailure(apiError(401, 'UNAUTHENTICATED')));
    const { component, navigate } = await setup({ resume });

    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(['/auth/sign-in'], {
        queryParams: { returnUrl: `/attempts/${ATTEMPT_ID}` },
      }),
    );
    expect(component.errorCode()).toBeNull();
    expect(component.attempt()).toBeNull();
  });
});

describe('TakeAttemptComponent — navigation', () => {
  it('moves between questions and clamps at both ends', async () => {
    const { component } = await setup();

    expect(component.currentIndex()).toBe(0);
    component.previous();
    expect(component.currentIndex()).toBe(0);

    component.next();
    expect(component.currentQuestion()?.attemptQuestionId).toBe(Q_MULTI);
    component.next();
    expect(component.currentQuestion()?.attemptQuestionId).toBe(Q_TEXT);
    component.next();
    expect(component.currentIndex()).toBe(2);

    component.goTo(0);
    expect(component.currentQuestion()?.attemptQuestionId).toBe(Q_SINGLE);
  });

  it('jumps straight to a question from the palette', async () => {
    const { component, fixture } = await setup();

    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const buttons = host.querySelectorAll<HTMLButtonElement>('nav ol button');
    expect(buttons).toHaveLength(3);
    buttons[2]!.click();

    expect(component.currentQuestion()?.attemptQuestionId).toBe(Q_TEXT);
  });
});

describe('TakeAttemptComponent — answered summary', () => {
  it('counts an answered question into the "N of M answered" line', async () => {
    const { component, fixture } = await setup();

    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const summaryBefore = host.querySelector('[data-testid="answered-summary"]')?.textContent;
    expect(component.answeredCount()).toBe(0);
    expect(summaryBefore).toContain('0');

    component.selectOnlyOption(component.questions()[0]!, OPT_A);
    fixture.detectChanges();

    expect(component.answeredCount()).toBe(1);
    const summaryAfter = host.querySelector('[data-testid="answered-summary"]')?.textContent;
    expect(summaryAfter).toContain('1');
    expect(summaryAfter).not.toBe(summaryBefore);
  });
});

describe('TakeAttemptComponent — autosave', () => {
  it('sends one option id for a single-choice answer', async () => {
    const { component, saveAnswer } = await setup();

    component.selectOnlyOption(component.questions()[0]!, OPT_A);
    await vi.waitFor(() => expect(component.saveState()).toBe('saved'));

    expect(saveAnswer).toHaveBeenCalledWith(ATTEMPT_ID, Q_SINGLE, {
      selectedOptionIds: [OPT_A],
      textAnswer: null,
    });
  });

  it('replaces rather than adds the selection on a single-choice question', async () => {
    const { component, saveAnswer } = await setup();

    component.selectOnlyOption(component.questions()[0]!, OPT_A);
    component.selectOnlyOption(component.questions()[0]!, OPT_B);
    await vi.waitFor(() => expect(component.saveState()).toBe('saved'));

    expect(saveAnswer).toHaveBeenLastCalledWith(ATTEMPT_ID, Q_SINGLE, {
      selectedOptionIds: [OPT_B],
      textAnswer: null,
    });
  });

  it('accumulates and removes ids on a multi-choice question', async () => {
    const { component, saveAnswer } = await setup();

    const multi = component.questions()[1]!;
    component.toggleOption(multi, OPT_B);
    component.toggleOption(multi, OPT_C);
    await vi.waitFor(() => expect(component.saveState()).toBe('saved'));
    expect(saveAnswer).toHaveBeenLastCalledWith(ATTEMPT_ID, Q_MULTI, {
      selectedOptionIds: [OPT_B, OPT_C],
      textAnswer: null,
    });

    component.toggleOption(multi, OPT_B);
    await vi.waitFor(() =>
      expect(saveAnswer).toHaveBeenLastCalledWith(ATTEMPT_ID, Q_MULTI, {
        selectedOptionIds: [OPT_C],
        textAnswer: null,
      }),
    );
  });

  it('sends a short answer with no option ids and clamps it to the contract bound', async () => {
    const { component, saveAnswer } = await setup();

    const text = component.questions()[2]!;
    component.onTextInput(text, 'x'.repeat(2_500));
    component.flushText();
    await vi.waitFor(() => expect(saveAnswer).toHaveBeenCalled());

    const body = saveAnswer.mock.calls[0]![2] as {
      selectedOptionIds: string[];
      textAnswer: string;
    };
    expect(body.selectedOptionIds).toEqual([]);
    expect(body.textAnswer).toHaveLength(2_000);
    expect(component.charactersLeft(text)).toBe(0);
  });

  it('retries a dropped connection until the answer is saved', async () => {
    const saveAnswer = vi
      .fn()
      .mockReturnValueOnce(httpFailure(new HttpErrorResponse({ status: 0 })))
      .mockReturnValueOnce(httpFailure(new HttpErrorResponse({ status: 0 })))
      .mockReturnValueOnce(of(undefined));
    const { component } = await setup({ saveAnswer });

    component.selectOnlyOption(component.questions()[0]!, OPT_A);

    await vi.waitFor(() => expect(component.saveState()).toBe('retrying'));
    component.retrySaves();
    await vi.waitFor(() => expect(component.saveState()).toBe('retrying'));
    component.retrySaves();

    await vi.waitFor(() => expect(component.saveState()).toBe('saved'));
    expect(saveAnswer).toHaveBeenCalledTimes(3);
  });

  it('never says saved after a failed write', async () => {
    const saveAnswer = vi.fn(() => httpFailure(apiError(400, 'VALIDATION_FAILED')));
    const { component, fixture } = await setup({ saveAnswer });

    component.selectOnlyOption(component.questions()[0]!, OPT_A);
    await vi.waitFor(() => expect(component.saveState()).toBe('failed'));

    fixture.detectChanges();
    const saveText =
      (fixture.nativeElement as HTMLElement).querySelector('[data-testid="save-state"]')
        ?.textContent ?? '';
    expect(saveText).toContain(translations.uz.attempt.saveState.failed);
    expect(saveText).not.toContain(translations.uz.attempt.saveState.saved);
  });

  it('closes the paper when an answer write comes back 410', async () => {
    const saveAnswer = vi.fn(() => httpFailure(apiError(410, 'ATTEMPT_DEADLINE_PASSED')));
    const { component, fixture } = await setup({ saveAnswer });

    component.selectOnlyOption(component.questions()[0]!, OPT_A);
    await vi.waitFor(() => expect(component.attemptClosedCode()).toBe('ATTEMPT_DEADLINE_PASSED'));

    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const panel = host.querySelector('[data-testid="attempt-closed"]');
    expect(panel).not.toBeNull();
    // The student is never stranded: the result is one click away.
    const reviewLink = panel!.querySelector<HTMLAnchorElement>('a[href]');
    expect(reviewLink?.getAttribute('href')).toBe(`/attempts/${ATTEMPT_ID}/review`);
  });

  it('redirects to sign-in, not the dead retry loop, when an autosave write 401s', async () => {
    const saveAnswer = vi.fn(() => httpFailure(apiError(401, 'UNAUTHENTICATED')));
    const { component, fixture, navigate } = await setup({ saveAnswer });

    component.selectOnlyOption(component.questions()[0]!, OPT_A);

    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(['/auth/sign-in'], {
        queryParams: { returnUrl: `/attempts/${ATTEMPT_ID}` },
      }),
    );
    expect(component.attemptClosedCode()).toBeNull();
    expect(component.sessionExpired()).toBe(true);

    // The retry button never arms: clicking it would just 401 again, forever.
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const saveState = host.querySelector('[data-testid="save-state"]');
    expect(saveState?.querySelector('button')).toBeNull();

    // A session-expired paper must not offer a submit a student can click into a redirect race.
    const submitButton = host.querySelector<HTMLButtonElement>('[data-testid="submit"]');
    expect(submitButton?.disabled).toBe(true);
  });

  it('leaves the retry UI alone when an autosave write 500s', async () => {
    const saveAnswer = vi.fn(() => httpFailure(new HttpErrorResponse({ status: 500 })));
    const { component, navigate } = await setup({ saveAnswer });

    component.selectOnlyOption(component.questions()[0]!, OPT_A);
    await vi.waitFor(() => expect(component.saveState()).toBe('retrying'));

    expect(navigate).not.toHaveBeenCalled();
    expect(component.attemptClosedCode()).toBeNull();
  });

  it('does not let a submit click after an autosave 401 re-arm the queue or race the redirect', async () => {
    const saveAnswer = vi.fn(() => httpFailure(apiError(401, 'UNAUTHENTICATED')));
    const submit = vi.fn(() => of({ attemptId: ATTEMPT_ID }));
    const { component, navigate } = await setup({ saveAnswer, submit });

    component.selectOnlyOption(component.questions()[0]!, OPT_A);
    await vi.waitFor(() => expect(component.sessionExpired()).toBe(true));
    expect(navigate).toHaveBeenCalledTimes(1);
    const saveCallsBeforeSubmit = saveAnswer.mock.calls.length;

    // A student clicking Submit in the window before the redirect actually lands must not
    // replay `queue.retryNow()` (which would 401 again and flip the retry button back on)
    // or fall into the "unsaved answers" banner.
    await component.submit();

    expect(saveAnswer).toHaveBeenCalledTimes(saveCallsBeforeSubmit);
    expect(submit).not.toHaveBeenCalled();
    expect(component.unsavedBlocked()).toBe(false);
    expect(component.sessionExpired()).toBe(true);
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('keeps the session-expired flag set even when a later terminal failure has a different code', async () => {
    const saveAnswer = vi
      .fn()
      .mockReturnValueOnce(httpFailure(apiError(401, 'UNAUTHENTICATED')))
      .mockReturnValueOnce(httpFailure(apiError(410, 'ATTEMPT_DEADLINE_PASSED')));
    const { component } = await setup({ saveAnswer });

    component.selectOnlyOption(component.questions()[0]!, OPT_A);
    await vi.waitFor(() => expect(component.sessionExpired()).toBe(true));

    component.toggleOption(component.questions()[1]!, OPT_B);
    await vi.waitFor(() => expect(component.attemptClosedCode()).toBe('ATTEMPT_DEADLINE_PASSED'));

    // The flag is component-owned and monotonic, not derived from the queue's shared
    // `failureCode` — a later, differently-coded terminal failure must not clear it.
    expect(component.sessionExpired()).toBe(true);
  });
});

describe('TakeAttemptComponent — submit', () => {
  it('disables the submit button in the DOM while a submit is in flight', async () => {
    let resolveSubmit: (() => void) | undefined;
    const submit = vi.fn(
      () =>
        new Observable<{ attemptId: string }>((subscriber) => {
          resolveSubmit = () => {
            subscriber.next({ attemptId: ATTEMPT_ID });
            subscriber.complete();
          };
        }),
    );
    const { component, fixture } = await setup({ submit });

    const submitPromise = component.submit();
    // Waiting on the mock itself (not just `submitting()`) guarantees the request has
    // actually subscribed — `submitting()` flips true synchronously, before that happens,
    // so asserting on it alone would race `resolveSubmit` still being unset below.
    await vi.waitFor(() => expect(submit).toHaveBeenCalled());
    expect(component.submitting()).toBe(true);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector<HTMLButtonElement>('[data-testid="submit"]')?.disabled).toBe(true);

    resolveSubmit?.();
    await submitPromise;
    fixture.detectChanges();
    expect(host.querySelector<HTMLButtonElement>('[data-testid="submit"]')?.disabled).toBe(false);
  });

  it('submits with an Idempotency-Key and moves to the review screen', async () => {
    const { component, submit, navigate } = await setup();

    component.selectOnlyOption(component.questions()[0]!, OPT_A);
    await component.submit();

    expect(submit).toHaveBeenCalledTimes(1);
    const [attemptId, key] = submit.mock.calls[0]! as [string, string];
    expect(attemptId).toBe(ATTEMPT_ID);
    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    expect(navigate).toHaveBeenCalledWith(['/attempts', ATTEMPT_ID, 'review'], {
      replaceUrl: true,
    });
    expect(component.submitting()).toBe(false);
  });

  it('flushes a typed short answer before submitting', async () => {
    const { component, saveAnswer, submit } = await setup();

    component.onTextInput(component.questions()[2]!, 'Syr Darya');
    await component.submit();

    expect(saveAnswer).toHaveBeenCalledWith(ATTEMPT_ID, Q_TEXT, {
      selectedOptionIds: [],
      textAnswer: 'Syr Darya',
    });
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('shows the closed panel and no score when submit returns 410', async () => {
    const submit = vi.fn(() => httpFailure(apiError(410, 'ATTEMPT_DEADLINE_PASSED')));
    const { component, fixture, navigate } = await setup({ submit });

    await component.submit();

    expect(component.attemptClosedCode()).toBe('ATTEMPT_DEADLINE_PASSED');
    expect(component.submitErrorCode()).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
    expect(component.submitting()).toBe(false);

    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('[data-testid="attempt-closed"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="submit"]')).toBeNull();
  });

  it('reports any other submit failure as a translated code', async () => {
    const submit = vi.fn(() => httpFailure(apiError(429, 'RATE_LIMITED')));
    const { component, navigate } = await setup({ submit });

    await component.submit();

    expect(component.submitErrorCode()).toBe('RATE_LIMITED');
    expect(component.attemptClosedCode()).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('redirects to sign-in, not the error box, when submit comes back 401', async () => {
    const submit = vi.fn(() => httpFailure(apiError(401, 'UNAUTHENTICATED')));
    const { component, navigate } = await setup({ submit });

    await component.submit();

    expect(navigate).toHaveBeenCalledWith(['/auth/sign-in'], {
      queryParams: { returnUrl: `/attempts/${ATTEMPT_ID}` },
    });
    expect(component.submitErrorCode()).toBeNull();
    expect(component.attemptClosedCode()).toBeNull();
    expect(component.submitting()).toBe(false);
  });

  it('refuses to submit while an answer has not reached the server', async () => {
    const saveAnswer = vi.fn(() => httpFailure(new HttpErrorResponse({ status: 0 })));
    const { component, submit, navigate } = await setup({ saveAnswer });

    component.selectOnlyOption(component.questions()[0]!, OPT_A);
    await vi.waitFor(() => expect(component.saveState()).toBe('retrying'));

    await component.submit();

    expect(component.unsavedBlocked()).toBe(true);
    expect(submit).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('keeps nothing from the graded body on this screen', async () => {
    const submit = vi.fn(() =>
      of({
        attemptId: ATTEMPT_ID,
        status: 'submitted',
        scorePercent: 100,
        pointsAwarded: 3,
        pointsPossible: 3,
        passed: true,
        pointsEarned: 10,
        review: [
          {
            attemptQuestionId: Q_SINGLE,
            prompt: 'Capital of Uzbekistan?',
            yourAnswer: [OPT_A],
            correctAnswer: [OPT_A],
            isCorrect: true,
            pointsAwarded: 1,
            explanation: 'Tashkent is the capital.',
          },
        ],
      }),
    );
    const { component, fixture } = await setup({ submit });

    await component.submit();

    // No answer key, correct answer or explanation may survive into this screen's state.
    expect(JSON.stringify(component.attempt())).not.toContain('isCorrect');
    expect(JSON.stringify(component.answers())).not.toContain(OPT_A);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain(
      'Tashkent is the capital.',
    );
  });
});
