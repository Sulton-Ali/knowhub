import { APIError } from 'better-auth';

import type { LocaleCode } from '@knowhub/contracts';

import { resolveRequestLocale } from '../http/accept-language';

export type SignupProfileFields = {
  firstName: string;
  lastName: string;
  dateOfBirth?: string;
  locale: LocaleCode;
};

function splitDisplayName(name: string): { firstName: string; lastName: string } {
  const trimmed = name.trim();
  if (!trimmed) {
    return { firstName: 'User', lastName: 'User' };
  }

  const spaceIndex = trimmed.indexOf(' ');
  if (spaceIndex === -1) {
    return { firstName: trimmed, lastName: trimmed };
  }

  const firstName = trimmed.slice(0, spaceIndex).trim();
  const lastName = trimmed.slice(spaceIndex + 1).trim();
  if (!firstName || !lastName) {
    return { firstName: trimmed, lastName: trimmed };
  }

  return { firstName, lastName };
}

function readStringField(body: Record<string, unknown>, key: string): string | undefined {
  const value = body[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

export function resolveLocaleFromAuthRequest(request: Request | undefined): LocaleCode {
  if (!request?.headers) {
    return 'uz';
  }
  const header = request.headers.get('accept-language') ?? undefined;
  return resolveRequestLocale(header);
}

const DATE_OF_BIRTH_FORMAT = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Validates a sign-up `dateOfBirth` string against the same rule as the
 * `user_profiles.dob_is_past` CHECK constraint (`docs/04-DATA-MODEL.md`): a real
 * calendar date, strictly before today (UTC, matching the `date` column with no
 * explicit server timezone). Returns the `details.fields[].code` sub-code to report,
 * or `null` when the value is valid. No minimum-age floor — the docs define none.
 */
export function validateDateOfBirth(value: string): 'INVALID_FORMAT' | 'MUST_BE_PAST_DATE' | null {
  if (!DATE_OF_BIRTH_FORMAT.test(value)) {
    return 'INVALID_FORMAT';
  }

  const [yearStr, monthStr, dayStr] = value.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const asUtcDate = new Date(Date.UTC(year, month - 1, day));
  const isRealCalendarDate =
    asUtcDate.getUTCFullYear() === year &&
    asUtcDate.getUTCMonth() === month - 1 &&
    asUtcDate.getUTCDate() === day;
  if (!isRealCalendarDate) {
    return 'INVALID_FORMAT';
  }

  const today = new Date().toISOString().slice(0, 10);
  if (value >= today) {
    return 'MUST_BE_PAST_DATE';
  }

  return null;
}

/**
 * `databaseHooks.user.create.before` guard (`create-better-auth.ts`) — runs before
 * better-auth inserts the `auth_user` row, so a malformed or future `dateOfBirth`
 * never leaves an orphaned account behind (review 2026-09-15; owner-approved 400,
 * 2026-09-27). Throws the same `VALIDATION_FAILED` envelope shape `ApiExceptionFilter`
 * would (`docs/05-API.md` § Errors), via better-auth's `APIError` — `/auth/*` is served
 * entirely by better-auth's node handler and never reaches Nest's filter
 * (`better-auth.middleware.ts`).
 */
export function assertValidSignupDateOfBirth(context: unknown): void {
  const record = context as { body?: Record<string, unknown> } | null | undefined;
  const body = record?.body ?? {};
  const raw = body['dateOfBirth'];

  // `undefined`, `null`, `""` and whitespace-only mean "not provided" — the field is
  // optional. A PRESENT value of any other type (number, boolean, object, array) is
  // malformed input, not an absent field (orchestrator ruling, 2026-09-27).
  if (raw === undefined || raw === null) {
    return;
  }
  if (typeof raw !== 'string') {
    throwInvalidDateOfBirth('INVALID_FORMAT');
  }

  const dateOfBirth = raw.trim();
  if (dateOfBirth.length === 0) {
    return;
  }

  const fieldCode = validateDateOfBirth(dateOfBirth);
  if (fieldCode === null) {
    return;
  }

  throwInvalidDateOfBirth(fieldCode);
}

function throwInvalidDateOfBirth(code: 'INVALID_FORMAT' | 'MUST_BE_PAST_DATE'): never {
  throw new APIError(400, {
    error: {
      code: 'VALIDATION_FAILED',
      message: 'Request body failed validation.',
      details: { fields: [{ path: 'dateOfBirth', code }] },
    },
  });
}

/**
 * Reads KnowHub sign-up profile fields from a better-auth hook context (`ctx.body` / request).
 */
export function parseSignupProfileFromAuthContext(
  context: unknown,
  fallbackName: string,
): SignupProfileFields {
  const record = context as
    { body?: Record<string, unknown>; request?: Request } | null | undefined;
  const body = record?.body ?? {};

  const firstName = readStringField(body, 'firstName');
  const lastName = readStringField(body, 'lastName');
  const dateOfBirth = readStringField(body, 'dateOfBirth');

  const fromName = splitDisplayName(fallbackName);

  return {
    firstName: firstName ?? fromName.firstName,
    lastName: lastName ?? fromName.lastName,
    ...(dateOfBirth ? { dateOfBirth } : {}),
    locale: resolveLocaleFromAuthRequest(record?.request),
  };
}
