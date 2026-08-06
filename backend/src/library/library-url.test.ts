import { describe, expect, it } from 'vitest';

import { hashLibraryUrl, normalizeLibraryUrl } from './library-url';

describe('normalizeLibraryUrl', () => {
  it.each([
    {
      name: 'lowercases host and strips www',
      input: 'https://WWW.LEX.uz/docs/1',
      expected: 'https://lex.uz/docs/1',
    },
    {
      name: 'strips trailing slash on non-root paths',
      input: 'https://www.lex.uz/docs/1/',
      expected: 'https://lex.uz/docs/1',
    },
    {
      name: 'keeps root path slash',
      input: 'https://www.example.com/',
      expected: 'https://example.com/',
    },
    {
      name: 'drops utm_* tracking params',
      input: 'https://lex.uz/docs/1?utm_source=telegram&utm_medium=social',
      expected: 'https://lex.uz/docs/1',
    },
    {
      name: 'drops fbclid',
      input: 'https://lex.uz/docs/1?fbclid=IwARabc&id=42',
      expected: 'https://lex.uz/docs/1?id=42',
    },
    {
      name: 'preserves non-tracking query params',
      input: 'https://lex.uz/docs/1?id=42',
      expected: 'https://lex.uz/docs/1?id=42',
    },
    {
      name: 'strips fragment',
      input: 'https://lex.uz/docs/1?id=42#section-2',
      expected: 'https://lex.uz/docs/1?id=42',
    },
    {
      name: 'collapses tracking-only differences',
      input: 'https://lex.uz/docs/1?utm_source=telegram',
      expected: 'https://lex.uz/docs/1',
    },
  ] satisfies { name: string; input: string; expected: string }[])(
    '$name',
    ({ input, expected }) => {
      expect(normalizeLibraryUrl(input)).toBe(expected);
    },
  );
});

describe('hashLibraryUrl', () => {
  it('hashes the normalised URL string (hex sha256)', () => {
    const a = hashLibraryUrl('https://www.lex.uz/docs/1/');
    const b = hashLibraryUrl('https://lex.uz/docs/1?utm_source=telegram');
    expect(a).toBe(b);
    expect(a).toMatch(/^[a-f0-9]{64}$/);
  });
});
