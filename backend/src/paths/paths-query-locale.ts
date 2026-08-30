import { ErrorCode, localeCodeSchema, type LocaleCode } from '@knowhub/contracts';

import { throwPathDomainError } from './paths-domain.error';

/** Validates optional `?locale=` on public read endpoints — mirrors
 * `content-query-locale.ts`'s `parseOptionalQueryLocale`. */
export function parseOptionalQueryLocale(raw: string | undefined): LocaleCode | undefined {
  if (raw === undefined || raw.trim().length === 0) {
    return undefined;
  }
  const parsed = localeCodeSchema.safeParse(raw.trim());
  if (!parsed.success) {
    throwPathDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'locale', code: 'INVALID_ENUM_VALUE' }],
    });
  }
  return parsed.data;
}
