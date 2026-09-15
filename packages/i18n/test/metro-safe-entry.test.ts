import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const nativeSourcePath = fileURLToPath(new URL('../src/native.js', import.meta.url));
const builtMainEntryPath = fileURLToPath(new URL('../dist/src/index.js', import.meta.url));
const builtNativeEntryPath = fileURLToPath(new URL('../dist/src/native.js', import.meta.url));

describe('Node-safe main entry (`.`)', () => {
  it('the built entry is loadable via a plain Node `import()` and exposes the full public surface', async () => {
    const built = (await import(builtMainEntryPath)) as Record<string, unknown>;

    expect(Object.keys(built).sort()).toEqual(['I18N_LOCALES', 'errorMessageKey', 'translations']);
    expect(built.I18N_LOCALES).toEqual(['uz', 'ru', 'en']);
    expect(Object.keys(built.translations as object).sort()).toEqual(['en', 'ru', 'uz']);
    expect((built.errorMessageKey as (code: string) => string)('foo')).toBe('errors.foo');
  });
});

describe('Metro-safe `react-native` condition entry (`src/native.js`)', () => {
  it('contains no import-attributes syntax (`with {` / `assert {`)', () => {
    const native = readFileSync(nativeSourcePath, 'utf8');

    expect(native).not.toContain('with {');
    expect(native).not.toContain('assert {');
  });

  it('exposes the same public surface, with matching values, as the main entry', async () => {
    const mainEntry = (await import(builtMainEntryPath)) as Record<string, unknown>;
    const nativeEntry = (await import(builtNativeEntryPath)) as Record<string, unknown>;

    expect(nativeEntry.I18N_LOCALES).toEqual(mainEntry.I18N_LOCALES);
    expect(nativeEntry.translations).toEqual(mainEntry.translations);
    const mainErrorMessageKey = mainEntry.errorMessageKey as (code: string) => string;
    const nativeErrorMessageKey = nativeEntry.errorMessageKey as (code: string) => string;
    expect(nativeErrorMessageKey('x')).toBe(mainErrorMessageKey('x'));
  });
});
