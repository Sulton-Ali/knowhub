import {
  ErrorCode,
  LOCALE_CODES,
  type CategoryTranslationsInput,
  type LocaleCode,
} from '@knowhub/contracts';

import { throwTaxonomyDomainError } from './taxonomy-domain.error';

/** Max `depth` column value — three levels (0, 1, 2). */
export const MAX_CATEGORY_DEPTH = 2;

export function assertCategoryDepthAllowed(depth: number): void {
  if (depth > MAX_CATEGORY_DEPTH) {
    throwTaxonomyDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'parentId', code: 'MAX_CATEGORY_DEPTH' }],
    });
  }
}

export function mergeTranslationMaps(
  existing: Map<LocaleCode, { name: string; description: string | null }>,
  patch: CategoryTranslationsInput | undefined,
): Map<LocaleCode, { name: string; description: string | null }> {
  const merged = new Map(existing);
  if (patch === undefined) {
    return merged;
  }
  for (const locale of LOCALE_CODES) {
    const input = patch[locale];
    if (input === undefined) {
      continue;
    }
    merged.set(locale, {
      name: input.name,
      description: input.description ?? null,
    });
  }
  return merged;
}

export function assertActivationTranslations(
  translations: Map<LocaleCode, { name: string; description: string | null }>,
): void {
  for (const locale of LOCALE_CODES) {
    const row = translations.get(locale);
    if (row === undefined || row.name.trim().length === 0) {
      throwTaxonomyDomainError(ErrorCode.MISSING_TRANSLATION);
    }
  }
}

export function assertSubtreeFitsMaxDepth(
  newRootDepth: number,
  maxDescendantRelativeDepth: number,
): void {
  if (newRootDepth + maxDescendantRelativeDepth > MAX_CATEGORY_DEPTH) {
    throwTaxonomyDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'parentId', code: 'MAX_CATEGORY_DEPTH' }],
    });
  }
}
