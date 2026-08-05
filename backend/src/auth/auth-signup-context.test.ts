import { describe, expect, it } from 'vitest';

import { parseSignupProfileFromAuthContext } from './auth-signup-context';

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
