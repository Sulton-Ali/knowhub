import { describe, expect, it } from 'vitest';

import { DEFAULT_REQUEST_LOCALE, resolveRequestLocale } from './accept-language';

describe('resolveRequestLocale', () => {
  it('defaults to uz when header is missing', () => {
    expect(resolveRequestLocale(undefined)).toBe('uz');
    expect(resolveRequestLocale('')).toBe('uz');
    expect(DEFAULT_REQUEST_LOCALE).toBe('uz');
  });

  it('resolves exact locale tags', () => {
    expect(resolveRequestLocale('en')).toBe('en');
    expect(resolveRequestLocale('ru')).toBe('ru');
    expect(resolveRequestLocale('uz')).toBe('uz');
  });

  it('resolves regional tags to primary language', () => {
    expect(resolveRequestLocale('en-US,en;q=0.9')).toBe('en');
    expect(resolveRequestLocale('ru-RU')).toBe('ru');
  });

  it('honours q-values and picks the best supported match', () => {
    expect(resolveRequestLocale('fr-FR, en;q=0.8, ru;q=0.6')).toBe('en');
    expect(resolveRequestLocale('de, ru;q=0.9, en;q=0.1')).toBe('ru');
  });

  it('falls back to uz for unsupported languages', () => {
    expect(resolveRequestLocale('fr, de, ja')).toBe('uz');
  });

  it('skips languages with q=0', () => {
    expect(resolveRequestLocale('en;q=0, ru')).toBe('ru');
    expect(resolveRequestLocale('en;q=0')).toBe('uz');
  });
});
