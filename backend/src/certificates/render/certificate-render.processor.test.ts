import type { Job } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';

import { CertificateRenderProcessor } from './certificate-render.processor';
import type { CertificateRenderJobPayload } from './certificate-render.job';
import type { CertificateRenderRepository } from './certificate-render.repository';
import type { CertificateRenderService } from './certificate-render.service';

const CERT_ID = '660e8400-e29b-41d4-a716-446655440000';

function makeJob(data: CertificateRenderJobPayload): Job<CertificateRenderJobPayload> {
  return { id: 'job-1', data } as Job<CertificateRenderJobPayload>;
}

/**
 * `finishedOn` mirrors BullMQ's own real field (`Job#moveToFailed`, verified against the
 * installed `bullmq@6.0.6` source — `certificate-render.processor.ts`'s own doc comment):
 * set only on the non-retry branch, i.e. exactly when nothing will retry this job. Passing
 * it here (rather than `attempts`/`attemptsMade`) is what lets these tests exercise T8
 * third fix-pass MINOR C directly, including the `UnrecoverableError`/`backoffStrategy:
 * -1` cases an attempts-count comparison alone would miss.
 */
function makeFailedJob(input: {
  data: CertificateRenderJobPayload | Record<string, unknown>;
  attemptsMade: number;
  finishedOn?: number;
}): Job<CertificateRenderJobPayload> {
  return {
    id: 'job-1',
    data: input.data,
    attemptsMade: input.attemptsMade,
    finishedOn: input.finishedOn,
  } as unknown as Job<CertificateRenderJobPayload>;
}

function makeProcessor(): {
  processor: CertificateRenderProcessor;
  render: ReturnType<typeof vi.fn>;
  recordRenderFailure: ReturnType<typeof vi.fn>;
} {
  const render = vi.fn(async () => undefined);
  const recordRenderFailure = vi.fn(async () => undefined);
  const service = { render } as unknown as CertificateRenderService;
  const repository = { recordRenderFailure } as unknown as CertificateRenderRepository;
  const processor = new CertificateRenderProcessor(service, repository);
  return { processor, render, recordRenderFailure };
}

describe('CertificateRenderProcessor.process', () => {
  it('calls render with the job payload’s certificateId', async () => {
    const { processor, render } = makeProcessor();

    await processor.process(makeJob({ certificateId: CERT_ID }));

    expect(render).toHaveBeenCalledWith(CERT_ID);
  });

  it('rejects a non-UUID certificateId instead of calling render', async () => {
    const { processor, render } = makeProcessor();
    const badJob = {
      id: 'job-2',
      data: { certificateId: 'not-a-uuid' },
    } as unknown as Job<CertificateRenderJobPayload>;

    await expect(processor.process(badJob)).rejects.toThrow();
    expect(render).not.toHaveBeenCalled();
  });
});

// T8 fix-pass MAJOR 2 — poison rows: `render_failure_count` must move on a job-level
// FINAL failure only, never on a mid-retry one (BullMQ's own `attempts: 5` already retries
// a transient failure without any help from this counter).
describe('CertificateRenderProcessor.onFailed', () => {
  it('does nothing when the job still has retries left (finishedOn unset)', async () => {
    const { processor, recordRenderFailure } = makeProcessor();
    const job = makeFailedJob({
      data: { certificateId: CERT_ID },
      attemptsMade: 2,
    });

    await processor.onFailed(job, new Error('transient boom'));

    expect(recordRenderFailure).not.toHaveBeenCalled();
  });

  it('records the failure once job.finishedOn is set (final attempt)', async () => {
    const { processor, recordRenderFailure } = makeProcessor();
    const job = makeFailedJob({
      data: { certificateId: CERT_ID },
      attemptsMade: 5,
      finishedOn: Date.now(),
    });

    await processor.onFailed(job, new Error('permanent boom'));

    expect(recordRenderFailure).toHaveBeenCalledWith(CERT_ID, 'permanent boom');
    expect(recordRenderFailure).toHaveBeenCalledTimes(1);
  });

  // T8 third fix-pass MINOR C — the case an `attemptsMade >= opts.attempts` comparison
  // alone would have missed: a `backoffStrategy` returning `-1` (or a thrown
  // `UnrecoverableError`) makes BullMQ give up well before `attemptsMade` reaches the
  // configured `attempts`, yet the job IS final — `job.finishedOn` catches this,
  // error-type-independently, because BullMQ sets it on the exact same non-retry branch.
  it('records the failure when finishedOn is set even though attemptsMade is far below the configured attempts', async () => {
    const { processor, recordRenderFailure } = makeProcessor();
    const job = makeFailedJob({
      data: { certificateId: CERT_ID },
      attemptsMade: 1, // configured attempts could be 5 — irrelevant to this check now
      finishedOn: Date.now(),
    });

    await processor.onFailed(job, new Error('unrecoverable boom'));

    expect(recordRenderFailure).toHaveBeenCalledWith(CERT_ID, 'unrecoverable boom');
  });

  it('does nothing when the job is undefined (BullMQ could not fetch job info)', async () => {
    const { processor, recordRenderFailure } = makeProcessor();

    await processor.onFailed(undefined, new Error('boom'));

    expect(recordRenderFailure).not.toHaveBeenCalled();
  });

  it('does not throw and logs instead when the job payload is malformed', async () => {
    const { processor, recordRenderFailure } = makeProcessor();
    const job = makeFailedJob({
      data: { certificateId: 'not-a-uuid' },
      attemptsMade: 5,
      finishedOn: Date.now(),
    });

    await expect(processor.onFailed(job, new Error('boom'))).resolves.toBeUndefined();
    expect(recordRenderFailure).not.toHaveBeenCalled();
  });

  // MAJOR A (T8 third fix-pass): `@OnWorkerEvent('failed')` is a bare EventEmitter
  // listener — an unguarded rejection here would become an unhandledRejection and kill
  // the whole worker process (Node 24 exits on one). `recordRenderFailure` throwing (e.g.
  // Postgres is down at the exact moment a render job also finally fails) must not
  // propagate out of `onFailed`.
  it('does not throw when recordRenderFailure itself rejects — logs instead', async () => {
    const { processor, recordRenderFailure } = makeProcessor();
    recordRenderFailure.mockRejectedValueOnce(new Error('db down'));
    const job = makeFailedJob({
      data: { certificateId: CERT_ID },
      attemptsMade: 5,
      finishedOn: Date.now(),
    });
    const errors: string[] = [];
    // Reaching into the private logger via bracket access to assert the loud log — the
    // same pattern this suite's sibling files don't need because they inject a fake
    // logger; `CertificateRenderProcessor` builds its own, so this spies on it instead.
    vi.spyOn(processor['logger'], 'error').mockImplementation((message: string) => {
      errors.push(message);
    });

    await expect(processor.onFailed(job, new Error('permanent boom'))).resolves.toBeUndefined();

    expect(recordRenderFailure).toHaveBeenCalledWith(CERT_ID, 'permanent boom');
    expect(
      errors.some(
        (m) => m.includes('certificate_render_job_failure_record_failed') && m.includes(CERT_ID),
      ),
    ).toBe(true);
    // The exhausted-job log still fires even though recording the failure itself failed.
    expect(errors.some((m) => m.includes('certificate_render_job_exhausted'))).toBe(true);
  });
});
