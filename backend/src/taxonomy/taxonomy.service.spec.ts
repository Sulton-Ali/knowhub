import { describe, expect, it } from 'vitest';

import { ErrorCode } from '@knowhub/contracts';

import {
  assertActivationTranslations,
  assertCategoryDepthAllowed,
  mergeTranslationMaps,
} from './taxonomy-rules';
import { throwTaxonomyDomainError } from './taxonomy-domain.error';

describe('taxonomy rules', () => {
  it('allows depth 0–2', () => {
    expect(() => assertCategoryDepthAllowed(0)).not.toThrow();
    expect(() => assertCategoryDepthAllowed(2)).not.toThrow();
  });

  it('rejects depth 3 with MAX_CATEGORY_DEPTH field', () => {
    try {
      assertCategoryDepthAllowed(3);
      expect.fail('expected throw');
    } catch (error) {
      expect(error).toMatchObject({
        code: ErrorCode.VALIDATION_FAILED,
        details: { fields: [{ path: 'parentId', code: 'MAX_CATEGORY_DEPTH' }] },
      });
    }
  });

  it('requires uz, ru and en for activation', () => {
    const map = mergeTranslationMaps(new Map(), {
      uz: { name: 'U' },
      ru: { name: 'R' },
    });
    try {
      assertActivationTranslations(map);
      expect.fail('expected throw');
    } catch (error) {
      expect(error).toMatchObject({ code: ErrorCode.MISSING_TRANSLATION });
    }
  });

  it('passes activation when all three locales present', () => {
    const map = mergeTranslationMaps(new Map(), {
      uz: { name: 'U' },
      ru: { name: 'R' },
      en: { name: 'E' },
    });
    expect(() => assertActivationTranslations(map)).not.toThrow();
  });
});

describe('throwTaxonomyDomainError', () => {
  it('sets code on thrown error', () => {
    try {
      throwTaxonomyDomainError(ErrorCode.NOT_FOUND);
    } catch (error) {
      expect((error as Error & { code: string }).code).toBe(ErrorCode.NOT_FOUND);
    }
  });
});
