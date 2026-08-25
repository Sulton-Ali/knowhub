import { HttpErrorResponse } from '@angular/common/http';
import { describe, expect, it, vi } from 'vitest';

import { AnswerSaveQueue, type AnswerDraft } from './answer-save-queue';

const Q1 = '0192b2e0-0000-7000-8000-0000000000c1';
const Q2 = '0192b2e0-0000-7000-8000-0000000000c2';
const OPTION_A = '0192b2e0-0000-7000-8000-0000000000d1';
const OPTION_B = '0192b2e0-0000-7000-8000-0000000000d2';

const draft = (optionId: string): AnswerDraft => ({
  selectedOptionIds: [optionId],
  textAnswer: null,
});

function offline(): HttpErrorResponse {
  return new HttpErrorResponse({ status: 0, statusText: 'Unknown Error' });
}

function apiError(status: number, code: string): HttpErrorResponse {
  return new HttpErrorResponse({ status, error: { error: { code } } });
}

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
      expect(next, 'expected the queue to be waiting out a backoff').toBeDefined();
      next!.release();
      await Promise.resolve();
      await Promise.resolve();
    },
  };
}

describe('AnswerSaveQueue', () => {
  it('saves a queued answer and reports it saved', async () => {
    const save = vi.fn(async () => undefined);
    const queue = new AnswerSaveQueue({ save });

    queue.enqueue(Q1, draft(OPTION_A));
    await queue.settle();

    expect(save).toHaveBeenCalledWith(Q1, draft(OPTION_A));
    expect(queue.stateOf(Q1)).toBe('saved');
    expect(queue.overallState()).toBe('saved');
    expect(queue.hasUnsaved()).toBe(false);
  });

  it('retries a network failure with backoff and eventually saves', async () => {
    const clock = controllableSleep();
    const save = vi
      .fn<(id: string, body: AnswerDraft) => Promise<void>>()
      .mockRejectedValueOnce(offline())
      .mockRejectedValueOnce(offline())
      .mockResolvedValueOnce(undefined);
    const queue = new AnswerSaveQueue({ save, sleep: clock.sleep });

    queue.enqueue(Q1, draft(OPTION_A));
    await queue.settle();

    // Parked in backoff after the first failure — not saved, and honest about it.
    expect(queue.stateOf(Q1)).toBe('retrying');
    expect(queue.hasUnsaved()).toBe(true);
    expect(clock.waits[0]?.ms).toBe(1_000);

    await clock.releaseNext();
    await queue.settle();
    expect(queue.stateOf(Q1)).toBe('retrying');
    expect(clock.waits[0]?.ms).toBe(2_000);

    await clock.releaseNext();
    await queue.settle();

    expect(save).toHaveBeenCalledTimes(3);
    expect(queue.stateOf(Q1)).toBe('saved');
    expect(queue.hasUnsaved()).toBe(false);
  });

  it('never reports saved after a terminal failure', async () => {
    const save = vi
      .fn<(id: string, body: AnswerDraft) => Promise<void>>()
      .mockRejectedValue(apiError(410, 'ATTEMPT_DEADLINE_PASSED'));
    const onFailure = vi.fn();
    const queue = new AnswerSaveQueue({ save, onFailure });

    queue.enqueue(Q1, draft(OPTION_A));
    await queue.settle();

    expect(queue.stateOf(Q1)).toBe('failed');
    expect(queue.overallState()).toBe('failed');
    expect(queue.hasUnsaved()).toBe(true);
    expect(queue.failureCode()).toBe('ATTEMPT_DEADLINE_PASSED');
    expect(onFailure).toHaveBeenCalledWith('ATTEMPT_DEADLINE_PASSED');
    // A terminal failure is not retried on its own.
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('keeps working on other answers after one fails terminally', async () => {
    const save = vi.fn(async (id: string) => {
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
    expect(queue.overallState()).toBe('failed');
  });

  it('does not mark an answer saved when a newer draft arrived mid-flight', async () => {
    let releaseFirst!: () => void;
    const firstInFlight = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const seen: AnswerDraft[] = [];
    const save = vi.fn(async (_id: string, body: AnswerDraft) => {
      seen.push(body);
      if (seen.length === 1) {
        await firstInFlight;
      }
    });
    const queue = new AnswerSaveQueue({ save });

    queue.enqueue(Q1, draft(OPTION_A));
    await Promise.resolve();
    queue.enqueue(Q1, draft(OPTION_B));
    releaseFirst();
    await queue.settle();

    expect(seen).toEqual([draft(OPTION_A), draft(OPTION_B)]);
    expect(queue.stateOf(Q1)).toBe('saved');
    expect(queue.hasUnsaved()).toBe(false);
  });

  it('leaves the server holding the latest draft after rapid edits', async () => {
    const save = vi.fn(async () => undefined);
    const queue = new AnswerSaveQueue({ save });

    queue.enqueue(Q1, draft(OPTION_A));
    queue.enqueue(Q1, draft(OPTION_B));
    await queue.settle();

    expect(save).toHaveBeenLastCalledWith(Q1, draft(OPTION_B));
    expect(queue.stateOf(Q1)).toBe('saved');
    expect(queue.hasUnsaved()).toBe(false);
  });

  it('retryNow skips the remaining backoff wait', async () => {
    const clock = controllableSleep();
    const save = vi
      .fn<(id: string, body: AnswerDraft) => Promise<void>>()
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
    const save = vi
      .fn<(id: string, body: AnswerDraft) => Promise<void>>()
      .mockRejectedValue(offline());
    const queue = new AnswerSaveQueue({ save, sleep: clock.sleep });

    queue.enqueue(Q1, draft(OPTION_A));

    await expect(queue.settle()).resolves.toBeUndefined();
    expect(queue.hasUnsaved()).toBe(true);
  });

  it('starts idle and reports idle for a question it has never seen', () => {
    const queue = new AnswerSaveQueue({ save: vi.fn(async () => undefined) });

    expect(queue.overallState()).toBe('idle');
    expect(queue.stateOf(Q1)).toBe('idle');
    expect(queue.hasUnsaved()).toBe(false);
  });
});
