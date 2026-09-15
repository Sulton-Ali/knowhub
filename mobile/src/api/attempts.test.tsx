import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';

jest.mock('./http', () => ({ apiFetch: jest.fn() }));

import { apiFetch } from './http';
import i18n from '../i18n';
import {
  AttemptsApiError,
  fetchAttemptReview,
  resumeAttempt,
  saveAnswer,
  startAttempt,
  submitAttempt,
  useSubmitAttempt,
} from './attempts';

const mockedApiFetch = apiFetch as jest.MockedFunction<typeof apiFetch>;

const ATTEMPT_ID = '0192b2e0-0000-7000-8000-0000000000a1';
const TEST_ID = '0192b2e0-0000-7000-8000-0000000000b1';
const Q_ID = '0192b2e0-0000-7000-8000-0000000000c1';
const OPT_ID = '0192b2e0-0000-7000-8000-0000000000d1';

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

const START_BODY = {
  attemptId: ATTEMPT_ID,
  testId: TEST_ID,
  attemptNo: 1,
  startedAt: '2026-08-04T10:00:00.000Z',
  deadlineAt: '2026-08-04T10:30:00.000Z',
  serverTime: '2026-08-04T10:00:00.000Z',
  pointsPossible: 1,
  questions: [
    {
      attemptQuestionId: Q_ID,
      type: 'single_choice',
      sortOrder: 1,
      pointsPossible: 1,
      prompt: 'Capital of Uzbekistan?',
      translationFallback: false,
      options: [{ id: OPT_ID, text: 'Tashkent' }],
    },
  ],
};

beforeEach(() => {
  jest.resetAllMocks();
});

describe('startAttempt', () => {
  it('POSTs to /v1/tests/{testId}/attempts with Accept-Language and an empty body', async () => {
    mockedApiFetch.mockResolvedValue(jsonResponse(201, START_BODY));

    const result = await startAttempt(TEST_ID, 'ru');

    expect(mockedApiFetch).toHaveBeenCalledWith(
      `/v1/tests/${TEST_ID}/attempts`,
      expect.objectContaining({ method: 'POST', body: '{}' }),
    );
    const [, init] = mockedApiFetch.mock.calls[0]!;
    expect((init!.headers as Record<string, string>)['Accept-Language']).toBe('ru');
    expect(result.attemptId).toBe(ATTEMPT_ID);
  });

  it('throws AttemptsApiError with the envelope code on a non-2xx response', async () => {
    mockedApiFetch.mockResolvedValue(
      jsonResponse(409, { error: { code: 'ATTEMPT_ALREADY_ACTIVE', message: 'x' } }),
    );

    await expect(startAttempt(TEST_ID, 'uz')).rejects.toMatchObject({
      code: 'ATTEMPT_ALREADY_ACTIVE',
      status: 409,
    });
  });

  it('reports status 0 when apiFetch never returns a Response (offline/timeout)', async () => {
    mockedApiFetch.mockRejectedValue(new TypeError('Network request failed'));

    await expect(startAttempt(TEST_ID, 'uz')).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      status: 0,
    });
  });

  it('rejects a 2xx body that fails the contract schema — never hands it to a screen', async () => {
    mockedApiFetch.mockResolvedValue(jsonResponse(201, { attemptId: ATTEMPT_ID }));

    await expect(startAttempt(TEST_ID, 'uz')).rejects.toBeInstanceOf(AttemptsApiError);
  });

  // MAJOR 3a (fix round on 48fcba2): `paper-secrecy.test.ts` proves the CONTRACT schema
  // rejects a leaked secret. These prove THIS CLIENT's own fetch wrapper actually uses
  // that schema — a future edit that swapped `attemptsFetch`'s `.safeParse` for a loose
  // `.parse`/cast, or pointed it at the wrong schema, would silently hand a leaked
  // secret straight to a screen and none of the tests above would catch it.
  it('rejects a 2xx body whose option carries isCorrect — never hands the leak to a screen', async () => {
    const leaking = {
      ...START_BODY,
      questions: [
        {
          ...START_BODY.questions[0],
          options: [{ id: OPT_ID, text: 'Tashkent', isCorrect: true }],
        },
      ],
    };
    mockedApiFetch.mockResolvedValue(jsonResponse(201, leaking));

    await expect(startAttempt(TEST_ID, 'uz')).rejects.toBeInstanceOf(AttemptsApiError);
  });

  it('rejects a 2xx body whose question carries explanation — never hands the leak to a screen', async () => {
    const leaking = {
      ...START_BODY,
      questions: [{ ...START_BODY.questions[0], explanation: 'Because it is the capital.' }],
    };
    mockedApiFetch.mockResolvedValue(jsonResponse(201, leaking));

    await expect(startAttempt(TEST_ID, 'uz')).rejects.toBeInstanceOf(AttemptsApiError);
  });
});

describe('resumeAttempt', () => {
  it('GETs /v1/attempts/{attemptId} and parses the frozen paper', async () => {
    mockedApiFetch.mockResolvedValue(jsonResponse(200, { ...START_BODY, answers: [] }));

    const result = await resumeAttempt(ATTEMPT_ID);

    expect(mockedApiFetch).toHaveBeenCalledWith(`/v1/attempts/${ATTEMPT_ID}`, {});
    expect(result.answers).toEqual([]);
  });

  // See `startAttempt`'s identical MAJOR 3a comment — resume carries the same paper.
  it('rejects a resumed paper whose option carries isCorrect', async () => {
    const leaking = {
      ...START_BODY,
      answers: [],
      questions: [
        {
          ...START_BODY.questions[0],
          options: [{ id: OPT_ID, text: 'Tashkent', isCorrect: false }],
        },
      ],
    };
    mockedApiFetch.mockResolvedValue(jsonResponse(200, leaking));

    await expect(resumeAttempt(ATTEMPT_ID)).rejects.toBeInstanceOf(AttemptsApiError);
  });
});

describe('saveAnswer', () => {
  it('PUTs the exact selectedOptionIds/textAnswer shape for a choice answer', async () => {
    mockedApiFetch.mockResolvedValue(jsonResponse(204, null));

    await saveAnswer(ATTEMPT_ID, Q_ID, { selectedOptionIds: [OPT_ID], textAnswer: null });

    const [url, init] = mockedApiFetch.mock.calls[0]!;
    expect(url).toBe(`/v1/attempts/${ATTEMPT_ID}/answers/${Q_ID}`);
    expect(init!.method).toBe('PUT');
    expect(JSON.parse(init!.body as string)).toEqual({
      selectedOptionIds: [OPT_ID],
      textAnswer: null,
    });
  });

  it('PUTs the exact shape for a short_answer draft — empty selectedOptionIds, text set', async () => {
    mockedApiFetch.mockResolvedValue(jsonResponse(204, null));

    await saveAnswer(ATTEMPT_ID, Q_ID, { selectedOptionIds: [], textAnswer: 'Samarkand' });

    const [, init] = mockedApiFetch.mock.calls[0]!;
    expect(JSON.parse(init!.body as string)).toEqual({
      selectedOptionIds: [],
      textAnswer: 'Samarkand',
    });
  });

  it('throws ATTEMPT_DEADLINE_PASSED on a 410 response', async () => {
    mockedApiFetch.mockResolvedValue(
      jsonResponse(410, { error: { code: 'ATTEMPT_DEADLINE_PASSED', message: 'x' } }),
    );

    await expect(
      saveAnswer(ATTEMPT_ID, Q_ID, { selectedOptionIds: [], textAnswer: null }),
    ).rejects.toMatchObject({ code: 'ATTEMPT_DEADLINE_PASSED', status: 410 });
  });
});

describe('submitAttempt', () => {
  it('POSTs with the Idempotency-Key header', async () => {
    mockedApiFetch.mockResolvedValue(
      jsonResponse(200, {
        attemptId: ATTEMPT_ID,
        status: 'submitted',
        scorePercent: 100,
        pointsAwarded: 1,
        pointsPossible: 1,
        passed: true,
        pointsEarned: 10,
        review: [],
      }),
    );

    await submitAttempt(ATTEMPT_ID, 'a-key');

    const [, init] = mockedApiFetch.mock.calls[0]!;
    expect((init!.headers as Record<string, string>)['Idempotency-Key']).toBe('a-key');
  });

  it('surfaces 410 ATTEMPT_DEADLINE_PASSED with no score body to parse', async () => {
    mockedApiFetch.mockResolvedValue(
      jsonResponse(410, { error: { code: 'ATTEMPT_DEADLINE_PASSED', message: 'x' } }),
    );

    await expect(submitAttempt(ATTEMPT_ID, 'a-key')).rejects.toMatchObject({
      code: 'ATTEMPT_DEADLINE_PASSED',
      status: 410,
    });
  });
});

describe('fetchAttemptReview', () => {
  it('GETs /v1/attempts/{attemptId}/review', async () => {
    mockedApiFetch.mockResolvedValue(
      jsonResponse(200, {
        attemptId: ATTEMPT_ID,
        status: 'submitted',
        scorePercent: 100,
        pointsAwarded: 1,
        pointsPossible: 1,
        passed: true,
        review: [],
      }),
    );

    await fetchAttemptReview(ATTEMPT_ID);

    expect(mockedApiFetch).toHaveBeenCalledWith(`/v1/attempts/${ATTEMPT_ID}/review`, {});
  });
});

function createWrapper() {
  // MINOR 6 (fix round on 48fcba2): `gcTime: 0` on `mutations` too, not just `queries` —
  // `useSubmitAttempt` is a mutation, and TanStack Query's mutation cache runs its OWN
  // 5-minute GC timer independent of the query cache's. Left at the query-only default,
  // that timer outlived the test (`queryClient.unmount()` below stops the QUERY cache's
  // garbage collection, not a still-running mutation's), which is what left a Jest
  // worker unable to exit gracefully (reproduced 3/3 before this fix).
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { gcTime: 0 } },
  });
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </I18nextProvider>
    );
  }
  return { Wrapper, queryClient };
}

describe('useSubmitAttempt — idempotency key reuse on retry', () => {
  it('sends the same Idempotency-Key on a second mutate() call for the same attempt', async () => {
    mockedApiFetch
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          attemptId: ATTEMPT_ID,
          status: 'submitted',
          scorePercent: 100,
          pointsAwarded: 1,
          pointsPossible: 1,
          passed: true,
          pointsEarned: 10,
          review: [],
        }),
      );
    const { Wrapper, queryClient } = createWrapper();
    const { result, unmount } = await renderHook(() => useSubmitAttempt(`retry-${ATTEMPT_ID}`), {
      wrapper: Wrapper,
    });

    await act(async () => {
      await expect(result.current.mutateAsync()).rejects.toBeDefined();
    });
    await act(async () => {
      await result.current.mutateAsync();
    });

    const firstInit = mockedApiFetch.mock.calls[0]![1]!;
    const secondInit = mockedApiFetch.mock.calls[1]![1]!;
    const firstKey = (firstInit.headers as Record<string, string>)['Idempotency-Key'];
    const secondKey = (secondInit.headers as Record<string, string>)['Idempotency-Key'];
    expect(firstKey).toBeDefined();
    expect(secondKey).toBe(firstKey);

    queryClient.clear();
    queryClient.unmount();
    unmount();
    await waitFor(() => expect(result.current.isPending).toBe(false));
  });
});
