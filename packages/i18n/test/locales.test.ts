import { describe, expect, it } from 'vitest';

import { DOCUMENTED_ERROR_CODES } from '@knowhub/contracts';

import { I18N_LOCALES, translations } from '../src/index.js';

describe('i18n locales', () => {
  it('defines uz, ru, en with matching error code keys', () => {
    expect(I18N_LOCALES).toEqual(['uz', 'ru', 'en']);

    for (const locale of I18N_LOCALES) {
      const errors = translations[locale].errors;
      const keys = Object.keys(errors).sort();
      expect(keys).toEqual([...DOCUMENTED_ERROR_CODES].sort());
    }
  });

  it('includes common chrome strings', () => {
    for (const locale of I18N_LOCALES) {
      const common = translations[locale].common;
      expect(common.appName).toBe('KnowHub');
      expect(common.languageSwitcher.label.length).toBeGreaterThan(0);
    }
  });
});
