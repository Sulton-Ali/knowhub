import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AttemptsSweepProcessor } from './attempts-sweep.processor';
import type { AttemptsSweepJobPayload } from './attempts-sweep.job';
import type { AttemptsSweepService, SweepResult } from './attempts-sweep.service';

function makeResult(overrides: Partial<SweepResult> = {}): SweepResult {
  return {
    due: 0,
    expired: 0,
    alreadyFinalised: 0,
    abandoned: 0,
    failed: 0,
    ...overrides,
  };
}

function makeJob(): Job<AttemptsSweepJobPayload> {
  return { id: 'job-1', data: {} } as Job<AttemptsSweepJobPayload>;
}

describe('AttemptsSweepProcessor', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('calls sweepOnce and validates the (empty) job payload', async () => {
    const sweepOnce = vi.fn(async () => makeResult());
    const sweepService = { sweepOnce } as unknown as AttemptsSweepService;
    const processor = new AttemptsSweepProcessor(sweepService);

    await processor.process(makeJob());

    expect(sweepOnce).toHaveBeenCalledOnce();
  });

  it('rejects a job payload with an unexpected field instead of calling sweepOnce', async () => {
    const sweepOnce = vi.fn(async () => makeResult());
    const sweepService = { sweepOnce } as unknown as AttemptsSweepService;
    const processor = new AttemptsSweepProcessor(sweepService);
    const badJob = {
      id: 'job-2',
      data: { extra: 'field' },
    } as unknown as Job<AttemptsSweepJobPayload>;

    await expect(processor.process(badJob)).rejects.toThrow();
    expect(sweepOnce).not.toHaveBeenCalled();
  });

  it('logs an error naming the stuck count when the run leaves attempts failed', async () => {
    const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const sweepOnce = vi.fn(async () => makeResult({ due: 3, failed: 2 }));
    const sweepService = { sweepOnce } as unknown as AttemptsSweepService;
    const processor = new AttemptsSweepProcessor(sweepService);

    await processor.process(makeJob());

    expect(errorSpy).toHaveBeenCalledOnce();
    expect(errorSpy.mock.calls[0]?.[0]).toContain('failed=2');
  });

  it('does not log at error level when nothing failed', async () => {
    const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const sweepOnce = vi.fn(async () => makeResult({ due: 3, expired: 3 }));
    const sweepService = { sweepOnce } as unknown as AttemptsSweepService;
    const processor = new AttemptsSweepProcessor(sweepService);

    await processor.process(makeJob());

    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('logs a normal line only when there was something to do', async () => {
    const logSpy = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const sweepOnce = vi.fn(async () => makeResult({ due: 0 }));
    const sweepService = { sweepOnce } as unknown as AttemptsSweepService;
    const processor = new AttemptsSweepProcessor(sweepService);

    await processor.process(makeJob());

    expect(logSpy).not.toHaveBeenCalled();
  });

  it('logs a normal line when there were due attempts', async () => {
    const logSpy = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const sweepOnce = vi.fn(async () => makeResult({ due: 5, expired: 5 }));
    const sweepService = { sweepOnce } as unknown as AttemptsSweepService;
    const processor = new AttemptsSweepProcessor(sweepService);

    await processor.process(makeJob());

    expect(logSpy).toHaveBeenCalledOnce();
    expect(logSpy.mock.calls[0]?.[0]).toContain('due=5');
  });
});
