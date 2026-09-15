import { AnswerSaveQueue, type AnswerDraft } from './answer-save-queue';
import { AttemptsApiError } from './attempts-api-error';

const Q1 = '0192b2e0-0000-7000-8000-0000000000c1';
const Q2 = '0192b2e0-0000-7000-8000-0000000000c2';
const OPTION_A = '0192b2e0-0000-7000-8000-0000000000d1';
const OPTION_B = '0192b2e0-0000-7000-8000-0000000000d2';

const draft = (optionId: string): AnswerDraft => ({
  selectedOptionIds: [optionId],
  textAnswer: null,
});

const offline = (): AttemptsApiError => new AttemptsApiError('INTERNAL_ERROR', 0);
const apiError = (status: number, code: string): AttemptsApiError =>
  new AttemptsApiError(code, status);

/** A `sleep` the test drives by hand, so backoff never costs real time. */
function controllableSleep() {
  const waits: Array<{ ms: number; release: () => void }> = [];
  const sleep = (ms: number): Promise<void> =>
    new Promise<void>((resolve) => waits.push({ ms, release: resolve }));
  return {
    sleep,
    waits,
    async releaseNext(): Promise<void> {
      const next = waits.shift();
      expect(next).toBeDefined();
      next!.release();
      await Promise.resolve();
      await Promise.resolve();
    },
  };
}

describe('AnswerSaveQueue', () => {
  it('saves a queued answer and reports it saved', async () => {
    const save = jest.fn(async () => undefined);
    const queue = new AnswerSaveQueue({ save });

    queue.enqueue(Q1, draft(OPTION_A));
    await queue.settle();

    expect(save).toHaveBeenCalledWith(Q1, draft(OPTION_A));
    expect(queue.stateOf(Q1)).toBe('saved');
    expect(queue.getSnapshot().overallState).toBe('saved');
    expect(queue.hasUnsaved()).toBe(false);
  });

  it('retries a network failure (status 0) with backoff and eventually saves', async () => {
    const clock = controllableSleep();
    const save = jest
      .fn<Promise<void>, [string, AnswerDraft]>()
      .mockRejectedValueOnce(offline())
      .mockRejectedValueOnce(offline())
      .mockResolvedValueOnce(undefined);
    const queue = new AnswerSaveQueue({ save, sleep: clock.sleep });

    queue.enqueue(Q1, draft(OPTION_A));
    await queue.settle();

    expect(queue.stateOf(Q1)).toBe('retrying');
    expect(queue.hasUnsaved()).toBe(true);
    expect(clock.waits[0]?.ms).toBe(1_000);

    await clock.releaseNext();
    await queue.settle();
    expect(clock.waits[0]?.ms).toBe(2_000);

    await clock.releaseNext();
    await queue.settle();

    expect(save).toHaveBeenCalledTimes(3);
    expect(queue.stateOf(Q1)).toBe('saved');
    expect(queue.hasUnsaved()).toBe(false);
  });

  it('never reports saved after a terminal failure, and surfaces the code', async () => {
    const save = jest
      .fn<Promise<void>, [string, AnswerDraft]>()
      .mockRejectedValue(apiError(410, 'ATTEMPT_DEADLINE_PASSED'));
    const onFailure = jest.fn();
    const queue = new AnswerSaveQueue({ save, onFailure });

    queue.enqueue(Q1, draft(OPTION_A));
    await queue.settle();

    expect(queue.stateOf(Q1)).toBe('failed');
    expect(queue.getSnapshot().overallState).toBe('failed');
    expect(queue.hasUnsaved()).toBe(true);
    expect(queue.getSnapshot().failureCode).toBe('ATTEMPT_DEADLINE_PASSED');
    expect(onFailure).toHaveBeenCalledWith('ATTEMPT_DEADLINE_PASSED');
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('keeps working on other answers after one fails terminally', async () => {
    const save = jest.fn(async (id: string) => {
      if (id === Q1) {
        throw apiError(400, 'VALIDATION_FAILED');
      }
    });
    const queue = new AnswerSaveQueue({ save });

    queue.enqueue(Q1, draft(OPTION_A));
    queue.enqueue(Q2, draft(OPTION_B));
    await queue.settle();

    expect(queue.stateOf(Q1)).toBe('failed');
    expect(queue.stateOf(Q2)).toBe('saved');
  });

  it('leaves the server holding the latest draft after rapid edits', async () => {
    const save = jest.fn(async () => undefined);
    const queue = new AnswerSaveQueue({ save });

    queue.enqueue(Q1, draft(OPTION_A));
    queue.enqueue(Q1, draft(OPTION_B));
    await queue.settle();

    expect(save).toHaveBeenLastCalledWith(Q1, draft(OPTION_B));
    expect(queue.hasUnsaved()).toBe(false);
  });

  it('retryNow skips the remaining backoff wait', async () => {
    const clock = controllableSleep();
    const save = jest
      .fn<Promise<void>, [string, AnswerDraft]>()
      .mockRejectedValueOnce(offline())
      .mockResolvedValueOnce(undefined);
    const queue = new AnswerSaveQueue({ save, sleep: clock.sleep });

    queue.enqueue(Q1, draft(OPTION_A));
    await queue.settle();
    expect(queue.stateOf(Q1)).toBe('retrying');

    queue.retryNow();
    await queue.settle();

    expect(save).toHaveBeenCalledTimes(2);
    expect(queue.stateOf(Q1)).toBe('saved');
  });

  it('settle resolves while offline instead of hanging on the retry loop', async () => {
    const clock = controllableSleep();
    const save = jest.fn<Promise<void>, [string, AnswerDraft]>().mockRejectedValue(offline());
    const queue = new AnswerSaveQueue({ save, sleep: clock.sleep });

    queue.enqueue(Q1, draft(OPTION_A));

    await expect(queue.settle()).resolves.toBeUndefined();
    expect(queue.hasUnsaved()).toBe(true);
  });

  it('starts idle and reports idle for a question it has never seen', () => {
    const queue = new AnswerSaveQueue({ save: jest.fn(async () => undefined) });

    expect(queue.getSnapshot().overallState).toBe('idle');
    expect(queue.stateOf(Q1)).toBe('idle');
    expect(queue.hasUnsaved()).toBe(false);
  });

  it('notifies subscribers on every state change', async () => {
    const save = jest.fn(async () => undefined);
    const queue = new AnswerSaveQueue({ save });
    const listener = jest.fn();
    queue.subscribe(listener);

    queue.enqueue(Q1, draft(OPTION_A));
    await queue.settle();

    expect(listener).toHaveBeenCalled();
  });

  describe('retry policy — which HTTP statuses are retryable', () => {
    it.each([408, 429, 500])(
      'retries a %i response with backoff and eventually saves',
      async (status) => {
        const clock = controllableSleep();
        const save = jest
          .fn<Promise<void>, [string, AnswerDraft]>()
          .mockRejectedValueOnce(apiError(status, 'INTERNAL_ERROR'))
          .mockResolvedValueOnce(undefined);
        const queue = new AnswerSaveQueue({ save, sleep: clock.sleep });

        queue.enqueue(Q1, draft(OPTION_A));
        await queue.settle();

        // Retrying, not failed — a retryable status must never reach the terminal state.
        expect(queue.stateOf(Q1)).toBe('retrying');
        expect(clock.waits[0]?.ms).toBe(1_000);

        await clock.releaseNext();
        await queue.settle();

        expect(save).toHaveBeenCalledTimes(2);
        expect(queue.stateOf(Q1)).toBe('saved');
      },
    );

    it.each([400, 401, 403, 404, 409, 410, 422])(
      'does not retry a %i response — it is the server\'s considered verdict',
      async (status) => {
        const save = jest
          .fn<Promise<void>, [string, AnswerDraft]>()
          .mockRejectedValue(apiError(status, 'VALIDATION_FAILED'));
        const queue = new AnswerSaveQueue({ save });

        queue.enqueue(Q1, draft(OPTION_A));
        await queue.settle();

        expect(queue.stateOf(Q1)).toBe('failed');
        expect(save).toHaveBeenCalledTimes(1);
      },
    );
  });
});
