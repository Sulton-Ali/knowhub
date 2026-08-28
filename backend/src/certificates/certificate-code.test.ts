import { describe, expect, it } from 'vitest';

import { CERTIFICATE_CODE_ALPHABET, CERTIFICATE_CODE_LENGTH } from './certificates.constants';
import { foldCertificateCodeInput, generateCertificateCode } from './certificate-code';

describe('generateCertificateCode', () => {
  it('produces a 12-char code using only the Crockford alphabet (no I/L/O/U)', () => {
    for (let i = 0; i < 200; i++) {
      const code = generateCertificateCode();
      expect(code).toHaveLength(CERTIFICATE_CODE_LENGTH);
      for (const ch of code) {
        expect(CERTIFICATE_CODE_ALPHABET.includes(ch)).toBe(true);
      }
      expect(code).not.toMatch(/[ILOU]/);
    }
  });

  it('does not repeat across a large sample (crypto.randomBytes, not sequential)', () => {
    const codes = new Set<string>();
    for (let i = 0; i < 5000; i++) {
      codes.add(generateCertificateCode());
    }
    // 12 chars from a 32-symbol alphabet is 2^60 possibilities — 5000 draws colliding
    // would mean the generator is broken (sequential, or a tiny effective range), not bad luck.
    expect(codes.size).toBe(5000);
  });
});

describe('foldCertificateCodeInput', () => {
  it('folds I/i/L/l to 1 and O/o to 0', () => {
    expect(foldCertificateCodeInput('K7H2M9QX4T3B')).toBe('K7H2M9QX4T3B');
    expect(foldCertificateCodeInput('K7HZM9QXAT3B'.replace('Z', 'I'))).toBe(
      'K7HZM9QXAT3B'.replace('Z', '1'),
    );
    expect(foldCertificateCodeInput('IiLlOo')).toBe('111100');
  });

  it('uppercases and trims before folding (citext case-insensitivity is separate)', () => {
    expect(foldCertificateCodeInput('  k7h2m9qx4t3b  ')).toBe('K7H2M9QX4T3B');
  });

  it('treats a code containing U (upper or lower) as not found — returns undefined', () => {
    expect(foldCertificateCodeInput('K7H2M9QXUT3B')).toBeUndefined();
    expect(foldCertificateCodeInput('k7h2m9qxut3b')).toBeUndefined();
  });

  it('returns undefined for an empty/whitespace-only input', () => {
    expect(foldCertificateCodeInput('')).toBeUndefined();
    expect(foldCertificateCodeInput('   ')).toBeUndefined();
  });
});
