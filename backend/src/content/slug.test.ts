import { describe, expect, it } from 'vitest';

import { generateSlug } from './slug';

describe('generateSlug', () => {
  it('transliterates a Cyrillic Russian title instead of stripping it', () => {
    expect(generateSlug('Привет, мир!')).toBe('privet-mir');
    // Stripping non-ASCII instead of transliterating would produce '' here.
    expect(generateSlug('Тест')).not.toBe('');
  });

  it('handles Uzbek okina characters (ʻ U+02BB and ʼ U+02BC), not apostrophes', () => {
    // "G'alaba" (victory) and "O'zbekiston" (Uzbekistan), one with each okina codepoint.
    expect(generateSlug('Gʻalaba va Oʼzbekiston')).toBe('galaba-va-ozbekiston');
  });

  it('folds both okina codepoints for the same word to the same slug', () => {
    expect(generateSlug('Oʻzbekiston')).toBe(generateSlug('Oʼzbekiston'));
  });

  it('transliterates Uzbek-specific Cyrillic letters (Ў, Қ, Ғ, Ҳ) instead of dropping them', () => {
    expect(generateSlug('Ғалаба')).toBe('galaba');
    expect(generateSlug('Қишлоқ')).toBe('qishloq');
    expect(generateSlug('Тўй')).toBe('toy');
    expect(generateSlug('Ўзбекистон')).toBe('ozbekiston');
  });

  it('produces the same slug for the Cyrillic and Latin spelling of the same Uzbek word', () => {
    expect(generateSlug('Ғалаба')).toBe(generateSlug('Gʻalaba'));
    expect(generateSlug('Қишлоқ')).toBe(generateSlug('Qishloq'));
    expect(generateSlug('Тўй')).toBe(generateSlug('Toʻy'));
    expect(generateSlug('Ўзбекистон')).toBe(generateSlug('Oʻzbekiston'));
  });

  it('falls back to a deterministic hash-based slug for a punctuation-only title', () => {
    const slug = generateSlug('!!!');
    expect(slug).toMatch(/^untitled-[0-9a-f]{8}$/);
    // Deterministic: the same title always produces the same fallback slug.
    expect(generateSlug('!!!')).toBe(slug);
    // Different meaningless titles do not collide with each other.
    expect(generateSlug('???')).not.toBe(slug);
  });

  it('lets two different titles collapse to the same slug (collision handled downstream)', () => {
    expect(generateSlug('Test Title!')).toBe(generateSlug('Test, Title?'));
    expect(generateSlug('Test Title!')).toBe('test-title');
  });

  it('is deterministic: the same title always produces the same slug', () => {
    const title = 'A Fully Ordinary Title';
    expect(generateSlug(title)).toBe(generateSlug(title));
  });

  it('produces a URL-safe, hyphen-separated, lowercase slug with no leading/trailing hyphens', () => {
    expect(generateSlug('  Hello   World  ')).toBe('hello-world');
    expect(generateSlug('C++ & Node.js: A Guide')).toBe('c-node-js-a-guide');
  });
});
