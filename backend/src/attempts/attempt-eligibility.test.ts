import { describe, expect, it } from 'vitest';

import { ErrorCode } from '@knowhub/contracts';

import { assertAttemptEligible, type AttemptEligibilityInput } from './attempt-eligibility';

const NOW = new Date('2026-08-08T10:00:00Z');

function baseInput(overrides: Partial<AttemptEligibilityInput> = {}): AttemptEligibilityInput {
  return {
    testStatus: 'published',
    availableFrom: null,
    availableTo: null,
    maxAttempts: null,
    priorAttemptsCount: 0,
    poolSize: 20,
    questionCount: 10,
    now: NOW,
    ...overrides,
  };
}

function codeOf(fn: () => void): string | undefined {
  try {
    fn();
    return undefined;
  } catch (error) {
    return (error as Error & { code?: string }).code;
  }
}

describe('assertAttemptEligible', () => {
  it('passes for an eligible attempt (no throw)', () => {
    expect(() => assertAttemptEligible(baseInput())).not.toThrow();
  });

  it('rejects an unpublished test with TEST_NOT_AVAILABLE', () => {
    const code = codeOf(() => assertAttemptEligible(baseInput({ testStatus: 'draft' })));
    expect(code).toBe(ErrorCode.TEST_NOT_AVAILABLE);
  });

  it('rejects an in_review test with TEST_NOT_AVAILABLE', () => {
    const code = codeOf(() => assertAttemptEligible(baseInput({ testStatus: 'in_review' })));
    expect(code).toBe(ErrorCode.TEST_NOT_AVAILABLE);
  });

  it('rejects before availableFrom with TEST_NOT_AVAILABLE', () => {
    const code = codeOf(() =>
      assertAttemptEligible(baseInput({ availableFrom: new Date('2026-08-09T00:00:00Z') })),
    );
    expect(code).toBe(ErrorCode.TEST_NOT_AVAILABLE);
  });

  it('allows exactly at availableFrom', () => {
    expect(() => assertAttemptEligible(baseInput({ availableFrom: NOW }))).not.toThrow();
  });

  it('rejects after availableTo with TEST_NOT_AVAILABLE', () => {
    const code = codeOf(() =>
      assertAttemptEligible(baseInput({ availableTo: new Date('2026-08-07T00:00:00Z') })),
    );
    expect(code).toBe(ErrorCode.TEST_NOT_AVAILABLE);
  });

  it('allows exactly at availableTo', () => {
    expect(() => assertAttemptEligible(baseInput({ availableTo: NOW }))).not.toThrow();
  });

  it('allows inside an availability window', () => {
    expect(() =>
      assertAttemptEligible(
        baseInput({
          availableFrom: new Date('2026-08-01T00:00:00Z'),
          availableTo: new Date('2026-08-31T00:00:00Z'),
        }),
      ),
    ).not.toThrow();
  });

  it('allows an unlimited maxAttempts (null) regardless of prior attempts', () => {
    expect(() =>
      assertAttemptEligible(baseInput({ maxAttempts: null, priorAttemptsCount: 999 })),
    ).not.toThrow();
  });

  it('allows the last remaining attempt (priorAttemptsCount just under maxAttempts)', () => {
    expect(() =>
      assertAttemptEligible(baseInput({ maxAttempts: 3, priorAttemptsCount: 2 })),
    ).not.toThrow();
  });

  it('rejects with MAX_ATTEMPTS_REACHED once priorAttemptsCount reaches maxAttempts', () => {
    const code = codeOf(() =>
      assertAttemptEligible(baseInput({ maxAttempts: 3, priorAttemptsCount: 3 })),
    );
    expect(code).toBe(ErrorCode.MAX_ATTEMPTS_REACHED);
  });

  it('rejects with MAX_ATTEMPTS_REACHED when priorAttemptsCount exceeds maxAttempts', () => {
    const code = codeOf(() =>
      assertAttemptEligible(baseInput({ maxAttempts: 3, priorAttemptsCount: 4 })),
    );
    expect(code).toBe(ErrorCode.MAX_ATTEMPTS_REACHED);
  });

  it('allows a pool exactly equal to questionCount', () => {
    expect(() =>
      assertAttemptEligible(baseInput({ poolSize: 10, questionCount: 10 })),
    ).not.toThrow();
  });

  it('rejects with POOL_TOO_SMALL when the pool is smaller than questionCount', () => {
    const code = codeOf(() => assertAttemptEligible(baseInput({ poolSize: 9, questionCount: 10 })));
    expect(code).toBe(ErrorCode.POOL_TOO_SMALL);
  });

  it('checks publish status before the availability window', () => {
    const code = codeOf(() =>
      assertAttemptEligible(
        baseInput({
          testStatus: 'draft',
          availableFrom: new Date('2026-08-09T00:00:00Z'),
        }),
      ),
    );
    expect(code).toBe(ErrorCode.TEST_NOT_AVAILABLE);
  });
});
