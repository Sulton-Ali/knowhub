import { describe, expect, it } from 'vitest';

import { ErrorCode } from '@knowhub/contracts';

import {
  assertPoolLargeEnough,
  assertSaneTestConfig,
} from './assessment-test-config';
import { throwAssessmentDomainError } from './assessment-domain.error';

describe('assertSaneTestConfig', () => {
  const base = {
    passScorePercent: 70,
    timeLimitSeconds: 1800,
    availableFrom: null,
    availableTo: null,
    grantsCertificate: false,
    certificateTemplateId: null,
  };

  it('accepts valid config', () => {
    expect(() => assertSaneTestConfig(base)).not.toThrow();
  });

  it('rejects pass score above 100', () => {
    expect(() => assertSaneTestConfig({ ...base, passScorePercent: 101 })).toThrow(
      expect.objectContaining({ code: ErrorCode.VALIDATION_FAILED }),
    );
  });

  it('rejects time limit below 30 seconds', () => {
    expect(() => assertSaneTestConfig({ ...base, timeLimitSeconds: 29 })).toThrow(
      expect.objectContaining({ code: ErrorCode.VALIDATION_FAILED }),
    );
  });

  it('rejects inverted availability window', () => {
    const from = new Date('2026-06-01T00:00:00.000Z');
    const to = new Date('2026-05-01T00:00:00.000Z');
    expect(() =>
      assertSaneTestConfig({ ...base, availableFrom: from, availableTo: to }),
    ).toThrow(expect.objectContaining({ code: ErrorCode.VALIDATION_FAILED }));
  });

  it('rejects grantsCertificate without template id', () => {
    expect(() =>
      assertSaneTestConfig({ ...base, grantsCertificate: true, certificateTemplateId: null }),
    ).toThrow(expect.objectContaining({ code: ErrorCode.VALIDATION_FAILED }));
  });
});

describe('assertPoolLargeEnough', () => {
  it('throws POOL_TOO_SMALL when pool is smaller than question count', () => {
    expect(() => assertPoolLargeEnough(5, 20)).toThrow(
      expect.objectContaining({ code: ErrorCode.POOL_TOO_SMALL }),
    );
  });
});

describe('throwAssessmentDomainError', () => {
  it('sets error code on thrown object', () => {
    try {
      throwAssessmentDomainError(ErrorCode.NOT_FOUND);
    } catch (error) {
      expect(error).toMatchObject({ code: ErrorCode.NOT_FOUND });
    }
  });
});
