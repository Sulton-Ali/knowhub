import { HttpErrorResponse } from '@angular/common/http';
import { ApplicationInitStatus, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { RenderMode } from '@angular/ssr';
import type { AttemptReviewResponse } from '@knowhub/contracts';
import { translations } from '@knowhub/i18n';
import { EMPTY, Observable, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AttemptsApiService } from '../../api/attempts-api.service';
import { routes } from '../../app.routes';
import { serverRoutes } from '../../app.routes.server';
import { provideKnowhubI18n } from '../../i18n/provide-knowhub-i18n';
import { AttemptReviewComponent } from './attempt-review.component';

const ATTEMPT_ID = '0192b2e0-0000-7000-8000-0000000000a1';
const Q_CORRECT = '0192b2e0-0000-7000-8000-0000000000c1';
const Q_WRONG = '0192b2e0-0000-7000-8000-0000000000c2';
const Q_UNANSWERED = '0192b2e0-0000-7000-8000-0000000000c3';

const t = translations.uz;

/** A fully revealed review: `reveal_answers = 'after_submit'`, so the key came back. */
function reviewBody(overrides: Partial<AttemptReviewResponse> = {}): AttemptReviewResponse {
  return {
    attemptId: ATTEMPT_ID,
    status: 'submitted',
    scorePercent: 66.67,
    pointsAwarded: 2,
    pointsPossible: 3,
    passed: false,
    review: [
      {
        attemptQuestionId: Q_CORRECT,
        prompt: 'Capital of Uzbekistan?',
        yourAnswer: ['Tashkent'],
        correctAnswer: ['Tashkent'],
        isCorrect: true,
        pointsAwarded: 2,
        explanation: 'Tashkent has been the capital since 1930.',
      },
      {
        attemptQuestionId: Q_WRONG,
        prompt: 'Longest river in Central Asia?',
        yourAnswer: ['Zarafshan'],
        correctAnswer: ['Amu Darya'],
        isCorrect: false,
        pointsAwarded: 0,
        explanation: 'The Amu Darya is about 2400 km long.',
      },
    ],
    ...overrides,
  };
}

/** The `never` gate: no `correctAnswer`, no `explanation`, but a real score all the same. */
function withheldBody(): AttemptReviewResponse {
  return {
    attemptId: ATTEMPT_ID,
    status: 'submitted',
    scorePercent: 50,
    pointsAwarded: 1,
    pointsPossible: 2,
    passed: false,
    review: [
      {
        attemptQuestionId: Q_CORRECT,
        prompt: 'Capital of Uzbekistan?',
        yourAnswer: ['Tashkent'],
        isCorrect: true,
        pointsAwarded: 1,
      },
      {
        attemptQuestionId: Q_WRONG,
        prompt: 'Longest river in Central Asia?',
        yourAnswer: ['Zarafshan'],
        isCorrect: false,
        pointsAwarded: 0,
      },
    ],
  };
}

/**
 * One entry revealed, one not. Nothing in the reveal gate produces this today — it is
 * per-test, so it is all-or-nothing — but the "answers are not shown" banner claims
 * something about EVERY entry, and only a mixed body can tell `every` from `some`.
 */
function mixedRevealBody(): AttemptReviewResponse {
  const body = withheldBody();
  return {
    ...body,
    review: [{ ...body.review[0]!, correctAnswer: ['Tashkent'] }, { ...body.review[1]! }],
  };
}

function apiError(status: number, code: string): Observable<never> {
  return throwError(() => new HttpErrorResponse({ status, error: { error: { code } } }));
}

type ApiStub = { review?: ReturnType<typeof vi.fn> };

async function setup(api: ApiStub = {}) {
  // Enough of `Router` for `RouterLink` to render a real `href`, so the way out of an
  // error screen is asserted as markup rather than as intent.
  const routerStub = {
    navigate: vi.fn(async () => true),
    url: `/attempts/${ATTEMPT_ID}/review`,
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
  const stub = { review: api.review ?? vi.fn(() => of(reviewBody())) };
  await TestBed.configureTestingModule({
    imports: [AttemptReviewComponent],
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
  const fixture = TestBed.createComponent(AttemptReviewComponent);
  fixture.detectChanges();
  // Transloco resolves its first value asynchronously, so a second pass is what puts the
  // translated text in the DOM.
  await fixture.whenStable();
  fixture.detectChanges();
  return {
    fixture,
    component: fixture.componentInstance,
    host: fixture.nativeElement as HTMLElement,
    navigate: routerStub.navigate,
    ...stub,
  };
}

function textOf(host: HTMLElement, selector: string): string {
  return host.querySelector(selector)?.textContent?.trim() ?? '';
}

afterEach(() => {
  TestBed.resetTestingModule();
});

describe('AttemptReviewComponent — a fully revealed review', () => {
  it('reads the review of the attempt in the URL', async () => {
    const { review } = await setup();

    expect(review).toHaveBeenCalledWith(ATTEMPT_ID);
  });

  it('shows the score, the points and the pass verdict', async () => {
    const { host } = await setup();

    expect(textOf(host, '[data-testid="review-score"]')).toBe('66.67%');
    expect(textOf(host, '[data-testid="review-points"]')).toBe('3 tadan 2 ta');
    expect(textOf(host, '[data-testid="review-passed"]')).toBe(t.attemptReview.failed);
    expect(textOf(host, '[data-testid="review-status"]')).toBe(t.attemptReview.status.submitted);
  });

  it('shows each question with the answer, the key and the explanation', async () => {
    const { host } = await setup();

    const items = host.querySelectorAll('[data-testid="review-item"]');
    expect(items).toHaveLength(2);

    const [first, second] = [items[0] as HTMLElement, items[1] as HTMLElement];
    expect(first.textContent).toContain('Capital of Uzbekistan?');
    expect(first.getAttribute('data-outcome')).toBe('correct');
    expect(textOf(first, '[data-testid="review-outcome"]')).toBe(t.attemptReview.outcome.correct);
    expect(textOf(first, '[data-testid="your-answer"]')).toBe('Tashkent');
    expect(textOf(first, '[data-testid="correct-answer"]')).toBe('Tashkent');
    expect(textOf(first, '[data-testid="explanation"]')).toContain('since 1930');

    expect(second.getAttribute('data-outcome')).toBe('incorrect');
    expect(textOf(second, '[data-testid="review-outcome"]')).toBe(
      t.attemptReview.outcome.incorrect,
    );
    expect(textOf(second, '[data-testid="your-answer"]')).toBe('Zarafshan');
    expect(textOf(second, '[data-testid="correct-answer"]')).toBe('Amu Darya');

    // The key came back, so nothing claims it was withheld.
    expect(host.querySelector('[data-testid="answers-withheld"]')).toBeNull();
  });

  it('shows the exact score the server sent, never a rounded one', async () => {
    // `score_percent` is `numeric(5, 2)` and the server compared that exact value against
    // `pass_score_percent`, which may itself be fractional (`z.number().positive()`, no
    // integer constraint). 70.59 misses a 70.6 pass mark. Rounding it to 70.6 for display
    // would print the threshold itself next to "Not passed" — a screen that appears to
    // contradict the server's own verdict.
    const review = vi.fn(() => of(reviewBody({ scorePercent: 70.59, passed: false })));
    const { host } = await setup({ review });

    expect(textOf(host, '[data-testid="review-score"]')).toBe('70.59%');
    expect(textOf(host, '[data-testid="review-score"]')).not.toBe('70.6%');
    expect(textOf(host, '[data-testid="review-passed"]')).toBe(t.attemptReview.failed);
  });

  it('carries no award fields over from a submit response', async () => {
    const { host } = await setup();

    // `pointsEarned`, `certificateCode` and `newBadges` describe a one-time award and are
    // deliberately absent from this endpoint; re-reading a review is never a second award.
    const body = reviewBody() as Record<string, unknown>;
    expect(body['pointsEarned']).toBeUndefined();
    expect(body['certificateCode']).toBeUndefined();
    expect(body['newBadges']).toBeUndefined();
    expect(host.textContent).not.toContain('certificate');
  });
});

describe('AttemptReviewComponent — the reveal gate withheld the key', () => {
  it('still shows the score and the per-question verdict without any answer key', async () => {
    const review = vi.fn(() => of(withheldBody()));
    const { host } = await setup({ review });

    // The student's own result is returned under `never` too, and must be visible.
    expect(textOf(host, '[data-testid="review-score"]')).toBe('50%');
    expect(textOf(host, '[data-testid="review-points"]')).toBe('2 tadan 1 ta');
    expect(textOf(host, '[data-testid="review-passed"]')).toBe(t.attemptReview.failed);

    const items = host.querySelectorAll('[data-testid="review-item"]');
    expect(items).toHaveLength(2);
    expect((items[0] as HTMLElement).getAttribute('data-outcome')).toBe('correct');
    expect((items[1] as HTMLElement).getAttribute('data-outcome')).toBe('incorrect');

    // Nothing invents a key that the server chose not to send.
    expect(host.querySelector('[data-testid="correct-answer"]')).toBeNull();
    expect(host.querySelector('[data-testid="explanation"]')).toBeNull();
    expect(textOf(host, '[data-testid="answers-withheld"]')).toBe(t.attemptReview.answersHidden);
  });

  it('does not claim answers are hidden when even one of them was revealed', async () => {
    const review = vi.fn(() => of(mixedRevealBody()));
    const { host } = await setup({ review });

    // The banner speaks for the whole paper. One revealed key makes it false, so it must
    // not appear — `some` in place of `every` is exactly the regression this pins.
    expect(host.querySelector('[data-testid="answers-withheld"]')).toBeNull();
    expect(host.querySelectorAll('[data-testid="correct-answer"]')).toHaveLength(1);
  });

  it('does not claim answers were withheld when the attempt has no questions', async () => {
    const review = vi.fn(() => of(withheldBody() as AttemptReviewResponse));
    review.mockReturnValue(of({ ...withheldBody(), review: [] }));
    const { host } = await setup({ review });

    expect(host.querySelector('[data-testid="answers-withheld"]')).toBeNull();
    expect(textOf(host, '[data-testid="review-empty"]')).toBe(t.attemptReview.empty);
  });
});

describe('AttemptReviewComponent — an unanswered question', () => {
  it('reads as unanswered, not as a wrong answer', async () => {
    const body = withheldBody();
    const review = vi.fn(() =>
      of({
        ...body,
        review: [
          ...body.review,
          {
            attemptQuestionId: Q_UNANSWERED,
            prompt: 'Name a river.',
            yourAnswer: [],
            isCorrect: false,
            pointsAwarded: 0,
          },
        ],
      }),
    );
    const { host, component } = await setup({ review });

    const items = host.querySelectorAll('[data-testid="review-item"]');
    expect(items).toHaveLength(3);
    const unanswered = items[2] as HTMLElement;

    expect(unanswered.getAttribute('data-outcome')).toBe('unanswered');
    expect(textOf(unanswered, '[data-testid="review-outcome"]')).toBe(
      t.attemptReview.outcome.unanswered,
    );
    expect(textOf(unanswered, '[data-testid="your-answer"]')).toBe(t.attemptReview.notAnswered);
    // It shares `isCorrect: false` with the wrong answer above it and must still not read
    // the same way.
    expect(textOf(unanswered, '[data-testid="review-outcome"]')).not.toBe(
      t.attemptReview.outcome.incorrect,
    );
    expect(component.outcomeOf(component.items()[1]!)).toBe('incorrect');
  });
});

describe('AttemptReviewComponent — an expired attempt', () => {
  it('renders a real result, not a failure state', async () => {
    const review = vi.fn(() =>
      of(
        reviewBody({
          status: 'expired',
          scorePercent: 85,
          pointsAwarded: 17,
          pointsPossible: 20,
          passed: true,
        }),
      ),
    );
    const { host } = await setup({ review });

    expect(host.querySelector('[data-testid="review-error"]')).toBeNull();
    expect(textOf(host, '[data-testid="review-score"]')).toBe('85%');
    expect(textOf(host, '[data-testid="review-points"]')).toBe('20 tadan 17 ta');
    expect(textOf(host, '[data-testid="review-passed"]')).toBe(t.attemptReview.passed);
    expect(textOf(host, '[data-testid="review-status"]')).toBe(t.attemptReview.status.expired);
    expect(textOf(host, '[data-testid="review-expired-note"]')).toBe(t.attemptReview.expiredNote);
    expect(host.querySelectorAll('[data-testid="review-item"]')).toHaveLength(2);
  });

  it('shows the expired note only for an expired attempt', async () => {
    const { host } = await setup();

    expect(host.querySelector('[data-testid="review-expired-note"]')).toBeNull();
  });
});

describe('AttemptReviewComponent — errors', () => {
  it('shows a translated screen and a way out for 404 NOT_FOUND', async () => {
    const review = vi.fn(() => apiError(404, 'NOT_FOUND'));
    const { host } = await setup({ review });

    expect(textOf(host, '[data-testid="review-error-message"]')).toBe(t.errors.NOT_FOUND);
    expect(host.querySelector('[data-testid="review-summary"]')).toBeNull();
    const link = host.querySelector<HTMLAnchorElement>('[data-testid="review-error"] a');
    expect(link?.getAttribute('href')).toBe('/');
    expect(link?.textContent?.trim()).toBe(t.common.backHome);
  });

  it('shows a translated screen for 409 ATTEMPT_NOT_GRADED', async () => {
    const review = vi.fn(() => apiError(409, 'ATTEMPT_NOT_GRADED'));
    const { host } = await setup({ review });

    expect(textOf(host, '[data-testid="review-error-message"]')).toBe(t.errors.ATTEMPT_NOT_GRADED);
    expect(host.querySelector('[data-testid="review-summary"]')).toBeNull();
    expect(host.querySelector('[data-testid="review-error"] a')).not.toBeNull();
  });

  it('never renders a server sentence, only the translated code', async () => {
    const review = vi.fn(() =>
      throwError(
        () =>
          new HttpErrorResponse({
            status: 409,
            error: { error: { code: 'ATTEMPT_NOT_GRADED', message: 'attempt is still running' } },
          }),
      ),
    );
    const { host } = await setup({ review });

    expect(host.textContent).not.toContain('attempt is still running');
    expect(textOf(host, '[data-testid="review-error-message"]')).toBe(t.errors.ATTEMPT_NOT_GRADED);
  });

  it('redirects to sign-in, not the error box, for 401 UNAUTHENTICATED', async () => {
    const review = vi.fn(() => apiError(401, 'UNAUTHENTICATED'));
    const { host, component, navigate } = await setup({ review });

    expect(navigate).toHaveBeenCalledWith(['/auth/sign-in'], {
      queryParams: { returnUrl: `/attempts/${ATTEMPT_ID}/review` },
    });
    expect(component.errorCode()).toBeNull();
    expect(host.querySelector('[data-testid="review-error"]')).toBeNull();
  });
});

describe('the review route', () => {
  it('is registered lazily', () => {
    const paths = routes.map((route) => route.path);
    expect(paths).toContain('attempts/:attemptId/review');
  });

  it('is covered by the client-only render mode for attempts', () => {
    // A graded paper with its answer key must never be prerendered or SSR-cached.
    const byPath = new Map(serverRoutes.map((route) => [route.path, route.renderMode]));
    expect(byPath.get('attempts/**')).toBe(RenderMode.Client);
    const attempts = serverRoutes.findIndex((route) => route.path === 'attempts/**');
    const catchAll = serverRoutes.findIndex((route) => route.path === '**');
    expect(attempts).toBeGreaterThanOrEqual(0);
    expect(attempts).toBeLessThan(catchAll);
  });
});
