import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const indexSourcePath = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const nativeSourcePath = fileURLToPath(new URL('../src/native.js', import.meta.url));
const builtEntryPath = fileURLToPath(new URL('../dist/src/index.js', import.meta.url));

/** Names of top-level `export const` / `export function` value bindings. */
function valueExportNames(source: string): string[] {
  return [...source.matchAll(/^export (?:const|function) (\w+)/gm)]
    .map((match) => match[1]!)
    .sort();
}

describe('Node-safe main entry (`.`)', () => {
  it('the built entry is loadable via a plain Node `import()` and exposes the full public surface', async () => {
    const built = (await import(builtEntryPath)) as Record<string, unknown>;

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

  it('exports the same value bindings as src/index.ts', () => {
    const indexSource = readFileSync(indexSourcePath, 'utf8');
    const nativeSource = readFileSync(nativeSourcePath, 'utf8');

    expect(valueExportNames(nativeSource)).toEqual(valueExportNames(indexSource));
  });
});
