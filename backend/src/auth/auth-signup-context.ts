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
