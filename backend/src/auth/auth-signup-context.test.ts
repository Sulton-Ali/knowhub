import { APIError } from 'better-auth';
import { describe, expect, it } from 'vitest';

import {
  assertValidSignupDateOfBirth,
  parseSignupProfileFromAuthContext,
  validateDateOfBirth,
} from './auth-signup-context';

describe('parseSignupProfileFromAuthContext', () => {
  it('reads firstName, lastName and locale from the sign-up body', () => {
    const profile = parseSignupProfileFromAuthContext(
      {
        body: {
          firstName: 'Ali',
          lastName: 'Karimov',
          dateOfBirth: '2000-01-15',
        },
        request: new Request('http://localhost', {
          headers: { 'accept-language': 'ru' },
        }),
      },
      'Fallback Name',
    );

    expect(profile).toEqual({
      firstName: 'Ali',
      lastName: 'Karimov',
      dateOfBirth: '2000-01-15',
      locale: 'ru',
    });
  });

  it('falls back to splitting the display name', () => {
    const profile = parseSignupProfileFromAuthContext({ body: {} }, 'Sara Yusupova');

    expect(profile.firstName).toBe('Sara');
    expect(profile.lastName).toBe('Yusupova');
    expect(profile.locale).toBe('uz');
  });
});

describe('validateDateOfBirth', () => {
  it('accepts a real calendar date in the past', () => {
    expect(validateDateOfBirth('2000-01-15')).toBeNull();
  });

  it('rejects a malformed value', () => {
    expect(validateDateOfBirth('not-a-date')).toBe('INVALID_FORMAT');
  });

  it('rejects a value with the wrong shape', () => {
    expect(validateDateOfBirth('15-01-2000')).toBe('INVALID_FORMAT');
  });

  it('rejects a calendar date that does not exist', () => {
    expect(validateDateOfBirth('2023-02-30')).toBe('INVALID_FORMAT');
  });

  it('rejects today', () => {
    const today = new Date().toISOString().slice(0, 10);
    expect(validateDateOfBirth(today)).toBe('MUST_BE_PAST_DATE');
  });

  it('rejects a future date', () => {
    const nextYear = new Date().getUTCFullYear() + 1;
    expect(validateDateOfBirth(`${nextYear}-01-01`)).toBe('MUST_BE_PAST_DATE');
  });
});

function expectValidationFailed(
  dateOfBirth: unknown,
  code: 'INVALID_FORMAT' | 'MUST_BE_PAST_DATE',
): void {
  try {
    assertValidSignupDateOfBirth({ body: { dateOfBirth } });
    throw new Error('expected assertValidSignupDateOfBirth to throw');
  } catch (error) {
    expect(error).toBeInstanceOf(APIError);
    const apiError = error as APIError;
    expect(apiError.statusCode).toBe(400);
    expect(apiError.body).toEqual({
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Request body failed validation.',
        details: { fields: [{ path: 'dateOfBirth', code }] },
      },
    });
  }
}

describe('assertValidSignupDateOfBirth', () => {
  it('does nothing when dateOfBirth is absent', () => {
    expect(() => assertValidSignupDateOfBirth({ body: {} })).not.toThrow();
  });

  it('does nothing when dateOfBirth is null', () => {
    expect(() => assertValidSignupDateOfBirth({ body: { dateOfBirth: null } })).not.toThrow();
  });

  it('does nothing when dateOfBirth is an empty string', () => {
    expect(() => assertValidSignupDateOfBirth({ body: { dateOfBirth: '' } })).not.toThrow();
  });

  it('does nothing when dateOfBirth is whitespace-only', () => {
    expect(() => assertValidSignupDateOfBirth({ body: { dateOfBirth: '   ' } })).not.toThrow();
  });

  it('does nothing for a valid dateOfBirth', () => {
    expect(() =>
      assertValidSignupDateOfBirth({ body: { dateOfBirth: '2000-01-15' } }),
    ).not.toThrow();
  });

  it('throws a 400 APIError with a VALIDATION_FAILED envelope for a malformed date', () => {
    expectValidationFailed('not-a-date', 'INVALID_FORMAT');
  });

  it('throws a 400 APIError with a VALIDATION_FAILED envelope for a future date', () => {
    const nextYear = new Date().getUTCFullYear() + 1;
    expectValidationFailed(`${nextYear}-01-01`, 'MUST_BE_PAST_DATE');
  });

  it('treats a present number as malformed input, not an absent field', () => {
    expectValidationFailed(20000115, 'INVALID_FORMAT');
  });

  it('treats a present object as malformed input, not an absent field', () => {
    expectValidationFailed({ year: 2000, month: 1, day: 15 }, 'INVALID_FORMAT');
  });

  it('treats a present boolean as malformed input, not an absent field', () => {
    expectValidationFailed(false, 'INVALID_FORMAT');
  });

  it('treats a present array as malformed input, not an absent field', () => {
    expectValidationFailed(['2000-01-15'], 'INVALID_FORMAT');
  });
});
