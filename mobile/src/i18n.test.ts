import { resolveDeviceLocale } from './i18n';

describe('resolveDeviceLocale', () => {
  it('maps a device locale of ru-RU (languageCode ru) to ru', () => {
    expect(resolveDeviceLocale([{ languageCode: 'ru' }])).toBe('ru');
  });

  it('maps a device locale of uz-Cyrl-UZ (languageCode uz) to uz', () => {
    expect(resolveDeviceLocale([{ languageCode: 'uz' }])).toBe('uz');
  });

  it('falls back to uz for an unsupported device locale (de-DE, languageCode de)', () => {
    expect(resolveDeviceLocale([{ languageCode: 'de' }])).toBe('uz');
  });

  it('falls back to uz when the device reports no locales', () => {
    expect(resolveDeviceLocale([])).toBe('uz');
  });

  it('skips unsupported locales ahead of a supported one, in device preference order', () => {
    expect(resolveDeviceLocale([{ languageCode: 'de' }, { languageCode: 'ru' }])).toBe('ru');
  });
});
