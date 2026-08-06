import { ErrorCode } from '@knowhub/contracts';

import { throwAssessmentDomainError } from './assessment-domain.error';

export type TestConfigSnapshot = {
  passScorePercent: number;
  timeLimitSeconds: number | null;
  availableFrom: Date | null;
  availableTo: Date | null;
  grantsCertificate: boolean;
  certificateTemplateId: string | null;
};

export function parsePassScorePercent(value: string | number): number {
  if (typeof value === 'number') {
    return value;
  }
  const parsed = Number(value);
  return parsed;
}

export function assertSaneTestConfig(state: TestConfigSnapshot): void {
  if (state.passScorePercent <= 0 || state.passScorePercent > 100) {
    throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'passScorePercent', code: 'INVALID_PASS_SCORE' }],
    });
  }

  if (state.timeLimitSeconds !== null && state.timeLimitSeconds < 30) {
    throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'timeLimitSeconds', code: 'INVALID_TIME_LIMIT' }],
    });
  }

  if (
    state.availableFrom !== null &&
    state.availableTo !== null &&
    state.availableTo <= state.availableFrom
  ) {
    throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'availableTo', code: 'INVALID_WINDOW' }],
    });
  }

  if (state.grantsCertificate && state.certificateTemplateId === null) {
    throwAssessmentDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'certificateTemplateId', code: 'CERT_NEEDS_TEMPLATE' }],
    });
  }
}

export function assertPoolLargeEnough(poolSize: number, questionCount: number): void {
  if (poolSize < questionCount) {
    throwAssessmentDomainError(ErrorCode.POOL_TOO_SMALL);
  }
}
