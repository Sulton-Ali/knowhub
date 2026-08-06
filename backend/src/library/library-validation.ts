import { z } from 'zod';

import { ErrorCode, localeCodeSchema, type LocaleCode } from '@knowhub/contracts';

import { throwLibraryDomainError } from './library-domain.error';

export type ValidationField = { path: string; code: string };

export function zodErrorToValidationFields(error: z.ZodError): ValidationField[] {
  return error.issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.map(String).join('.') : 'body',
    code: issue.code.toUpperCase(),
  }));
}

/** Validates optional `?locale=` on public read endpoints. */
export function parseOptionalQueryLocale(raw: string | undefined): LocaleCode | undefined {
  if (raw === undefined || raw.trim().length === 0) {
    return undefined;
  }
  const parsed = localeCodeSchema.safeParse(raw.trim());
  if (!parsed.success) {
    throwLibraryDomainError(ErrorCode.VALIDATION_FAILED, {
      fields: [{ path: 'locale', code: 'INVALID_ENUM_VALUE' }],
    });
  }
  return parsed.data;
}
