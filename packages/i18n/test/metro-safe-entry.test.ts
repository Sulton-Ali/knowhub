import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const distEntryPath = fileURLToPath(new URL('../dist/src/index.js', import.meta.url));

describe('Metro-safe main entry', () => {
  it('built dist entry contains no import-attributes syntax (`with {` / `assert {`)', () => {
    expect(existsSync(distEntryPath)).toBe(true);
    const built = readFileSync(distEntryPath, 'utf8');

    expect(built).not.toContain('with {');
    expect(built).not.toContain('assert {');
  });
});
