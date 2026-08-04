import { describe, expect, it } from 'vitest';

import { LOCALE_CODES, localeCodeSchema } from '../src/locale.js';

describe('localeCodeSchema', () => {
  it('accepts uz, ru, en', () => {
    for (const locale of LOCALE_CODES) {
      expect(localeCodeSchema.safeParse(locale).success).toBe(true);
    }
  });

  it('rejects invalid locales', () => {
    expect(localeCodeSchema.safeParse('fr').success).toBe(false);
    expect(localeCodeSchema.safeParse('').success).toBe(false);
    expect(localeCodeSchema.safeParse('UZ').success).toBe(false);
  });
});
