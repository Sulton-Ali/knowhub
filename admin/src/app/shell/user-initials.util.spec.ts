import { describe, expect, it } from 'vitest';

import { userInitials } from './user-initials.util';

describe('userInitials', () => {
  it('takes the first letter of the first two words, uppercased', () => {
    expect(userInitials('Aziza Karimova')).toBe('AK');
  });

  it('falls back to one letter for a single-word name', () => {
    expect(userInitials('Moderator')).toBe('M');
  });

  it('collapses repeated whitespace between words', () => {
    expect(userInitials('  Bekzod   Toshev  ')).toBe('BT');
  });

  it('returns an empty string for an empty name', () => {
    expect(userInitials('')).toBe('');
  });

  it('returns an empty string for a whitespace-only name', () => {
    expect(userInitials('   ')).toBe('');
  });
});
