import { describe, expect, it } from 'vitest';

import { withHealthProbeDeadline } from './health-probe-deadline';

describe('withHealthProbeDeadline', () => {
  it('resolves when work finishes before the deadline', async () => {
    await expect(withHealthProbeDeadline(Promise.resolve('ok'), 50)).resolves.toBe('ok');
  });

  it('rejects when work exceeds the deadline', async () => {
    const hanging = new Promise<string>(() => undefined);
    await expect(withHealthProbeDeadline(hanging, 20)).rejects.toThrow('probe_deadline_exceeded');
  });
});
