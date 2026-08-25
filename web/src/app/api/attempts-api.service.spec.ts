import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { KNOWHUB_API_BASE_URL } from '../auth/knowhub-api-url';
import { AttemptsApiService } from './attempts-api.service';

const ATTEMPT_ID = '0192b2e0-0000-7000-8000-0000000000a1';
const TEST_ID = '0192b2e0-0000-7000-8000-0000000000b1';
const QUESTION_ID = '0192b2e0-0000-7000-8000-0000000000c1';
const OPTION_ID = '0192b2e0-0000-7000-8000-0000000000d1';

const startBody = {
  attemptId: ATTEMPT_ID,
  testId: TEST_ID,
  attemptNo: 1,
  startedAt: '2026-08-04T10:00:00.000Z',
  deadlineAt: '2026-08-04T10:30:00.000Z',
  serverTime: '2026-08-04T10:00:00.000Z',
  pointsPossible: 2,
  questions: [
    {
      attemptQuestionId: QUESTION_ID,
      type: 'single_choice',
      sortOrder: 1,
      pointsPossible: 1,
      prompt: 'Capital of Uzbekistan?',
      translationFallback: false,
      options: [{ id: OPTION_ID, text: 'Tashkent' }],
    },
  ],
};

describe('AttemptsApiService', () => {
  let service: AttemptsApiService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: KNOWHUB_API_BASE_URL, useValue: 'https://api.test' },
      ],
    });
    service = TestBed.inject(AttemptsApiService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  it('starts an attempt with the locale as Accept-Language', async () => {
    const promise = new Promise((resolve) => service.start(TEST_ID, 'ru').subscribe(resolve));

    const req = httpMock.expectOne(`https://api.test/v1/tests/${TEST_ID}/attempts`);
    expect(req.request.method).toBe('POST');
    expect(req.request.headers.get('Accept-Language')).toBe('ru');
    expect(req.request.withCredentials).toBe(true);
    req.flush(startBody);

    await expect(promise).resolves.toMatchObject({ attemptId: ATTEMPT_ID });
    httpMock.verify();
  });

  it('rejects a start body that leaks an answer key on an option', async () => {
    const leaked = {
      ...startBody,
      questions: [
        {
          ...startBody.questions[0],
          options: [{ id: OPTION_ID, text: 'Tashkent', isCorrect: true }],
        },
      ],
    };
    const failure = new Promise<unknown>((resolve) =>
      service.start(TEST_ID, 'en').subscribe({ error: resolve }),
    );

    httpMock.expectOne(`https://api.test/v1/tests/${TEST_ID}/attempts`).flush(leaked);

    await expect(failure).resolves.toBeInstanceOf(Error);
    httpMock.verify();
  });

  it('resumes an attempt with its recorded answers', async () => {
    const promise = new Promise((resolve) => service.resume(ATTEMPT_ID).subscribe(resolve));

    const req = httpMock.expectOne(`https://api.test/v1/attempts/${ATTEMPT_ID}`);
    expect(req.request.method).toBe('GET');
    req.flush({
      ...startBody,
      answers: [
        { attemptQuestionId: QUESTION_ID, selectedOptionIds: [OPTION_ID], textAnswer: null },
      ],
    });

    await expect(promise).resolves.toMatchObject({
      answers: [{ attemptQuestionId: QUESTION_ID, selectedOptionIds: [OPTION_ID] }],
    });
    httpMock.verify();
  });

  it('upserts an answer with PUT on the attempt-question path', async () => {
    const done = new Promise((resolve) =>
      service
        .saveAnswer(ATTEMPT_ID, QUESTION_ID, { selectedOptionIds: [OPTION_ID], textAnswer: null })
        .subscribe(resolve),
    );

    const req = httpMock.expectOne(
      `https://api.test/v1/attempts/${ATTEMPT_ID}/answers/${QUESTION_ID}`,
    );
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ selectedOptionIds: [OPTION_ID], textAnswer: null });
    expect(req.request.withCredentials).toBe(true);
    req.flush(null, { status: 204, statusText: 'No Content' });

    await done;
    httpMock.verify();
  });

  it('sends the Idempotency-Key header on submit', async () => {
    const key = '0192b2e0-0000-7000-8000-0000000000e1';
    const promise = new Promise((resolve) => service.submit(ATTEMPT_ID, key).subscribe(resolve));

    const req = httpMock.expectOne(`https://api.test/v1/attempts/${ATTEMPT_ID}/submit`);
    expect(req.request.method).toBe('POST');
    expect(req.request.headers.get('Idempotency-Key')).toBe(key);
    req.flush({
      attemptId: ATTEMPT_ID,
      status: 'submitted',
      scorePercent: 100,
      pointsAwarded: 2,
      pointsPossible: 2,
      passed: true,
      pointsEarned: 10,
      review: [],
    });

    await expect(promise).resolves.toMatchObject({ passed: true });
    httpMock.verify();
  });

  it('reads the review of a graded attempt', async () => {
    const promise = new Promise((resolve) => service.review(ATTEMPT_ID).subscribe(resolve));

    const req = httpMock.expectOne(`https://api.test/v1/attempts/${ATTEMPT_ID}/review`);
    expect(req.request.method).toBe('GET');
    expect(req.request.withCredentials).toBe(true);
    req.flush({
      attemptId: ATTEMPT_ID,
      status: 'expired',
      scorePercent: 50,
      pointsAwarded: 1,
      pointsPossible: 2,
      passed: false,
      review: [
        {
          attemptQuestionId: QUESTION_ID,
          prompt: 'Capital of Uzbekistan?',
          yourAnswer: ['Tashkent'],
          correctAnswer: ['Tashkent'],
          isCorrect: true,
          pointsAwarded: 1,
        },
      ],
    });

    await expect(promise).resolves.toMatchObject({
      status: 'expired',
      review: [{ correctAnswer: ['Tashkent'], isCorrect: true }],
    });
    httpMock.verify();
  });

  it('keeps a review whose reveal gate withheld the answer key', async () => {
    // `correctAnswer` and `explanation` are optional in the contract: under
    // `reveal_answers = 'never'` the server sends neither, and that body is still valid.
    const promise = new Promise((resolve) => service.review(ATTEMPT_ID).subscribe(resolve));

    httpMock.expectOne(`https://api.test/v1/attempts/${ATTEMPT_ID}/review`).flush({
      attemptId: ATTEMPT_ID,
      status: 'submitted',
      scorePercent: 0,
      pointsAwarded: 0,
      pointsPossible: 2,
      passed: false,
      review: [
        {
          attemptQuestionId: QUESTION_ID,
          prompt: 'Capital of Uzbekistan?',
          yourAnswer: [],
          isCorrect: false,
          pointsAwarded: 0,
        },
      ],
    });

    const parsed = (await promise) as { review: Record<string, unknown>[] };
    expect(parsed.review[0]).toEqual({
      attemptQuestionId: QUESTION_ID,
      prompt: 'Capital of Uzbekistan?',
      yourAnswer: [],
      isCorrect: false,
      pointsAwarded: 0,
    });
    httpMock.verify();
  });
});
