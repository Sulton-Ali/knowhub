import { describe, expect, it } from 'vitest';

import { throwIfAuthClientError } from './auth-client-result';

describe('throwIfAuthClientError', () => {
  it('throws the better-fetch error object for forms to map', () => {
    const error = { body: { error: { code: 'INVALID_EMAIL_OR_PASSWORD' } } };

    expect(() => throwIfAuthClientError({ data: null, error })).toThrow(error);
  });

  it('does nothing when error is absent', () => {
    expect(() => throwIfAuthClientError({ data: { ok: true } })).not.toThrow();
  });
});
