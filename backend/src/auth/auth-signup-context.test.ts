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

describe('assertValidSignupDateOfBirth', () => {
  it('does nothing when dateOfBirth is absent', () => {
    expect(() => assertValidSignupDateOfBirth({ body: {} })).not.toThrow();
  });

  it('does nothing for a valid dateOfBirth', () => {
    expect(() =>
      assertValidSignupDateOfBirth({ body: { dateOfBirth: '2000-01-15' } }),
    ).not.toThrow();
  });

  it('throws a 400 APIError with a VALIDATION_FAILED envelope for a malformed date', () => {
    try {
      assertValidSignupDateOfBirth({ body: { dateOfBirth: 'not-a-date' } });
      throw new Error('expected assertValidSignupDateOfBirth to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(APIError);
      const apiError = error as APIError;
      expect(apiError.statusCode).toBe(400);
      expect(apiError.body).toEqual({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Request body failed validation.',
          details: { fields: [{ path: 'dateOfBirth', code: 'INVALID_FORMAT' }] },
        },
      });
    }
  });

  it('throws a 400 APIError with a VALIDATION_FAILED envelope for a future date', () => {
    const nextYear = new Date().getUTCFullYear() + 1;
    try {
      assertValidSignupDateOfBirth({ body: { dateOfBirth: `${nextYear}-01-01` } });
      throw new Error('expected assertValidSignupDateOfBirth to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(APIError);
      const apiError = error as APIError;
      expect(apiError.statusCode).toBe(400);
      expect(apiError.body).toEqual({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Request body failed validation.',
          details: { fields: [{ path: 'dateOfBirth', code: 'MUST_BE_PAST_DATE' }] },
        },
      });
    }
  });
});
