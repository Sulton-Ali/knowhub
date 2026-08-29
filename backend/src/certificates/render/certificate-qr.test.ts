import { describe, expect, it, vi } from 'vitest';

import { certificateVerifyUrl } from './certificate-render.constants';
import { generateCertificateQrPng } from './certificate-qr';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe('certificateVerifyUrl', () => {
  it('builds the exact `https://knowhub.app/verify/{code}` pattern (docs/03-ARCHITECTURE.md § 5)', () => {
    expect(certificateVerifyUrl('K7H2M9QX4T3B')).toBe('https://knowhub.app/verify/K7H2M9QX4T3B');
  });
});

describe('generateCertificateQrPng', () => {
  it('returns real PNG bytes (magic number check)', async () => {
    const png = await generateCertificateQrPng('K7H2M9QX4T3B');
    expect(png.subarray(0, 8)).toEqual(PNG_MAGIC);
    expect(png.length).toBeGreaterThan(100);
  });

  it('encodes the code’s own verify URL, not a different code’s', async () => {
    const pngA = await generateCertificateQrPng('AAAAAAAAAAAA');
    const pngB = await generateCertificateQrPng('BBBBBBBBBBBB');
    // Two different payloads produce two different QR bitmaps — a cheap, dependency-free
    // proxy for "this actually encodes the code" without adding a QR *decoder* dependency
    // (only `qrcode` — the encoder — is owner-approved). The exact URL string this
    // function feeds to `qrcode` is unit-tested directly below via a spy, which is the
    // precise assertion; this is the belt-and-braces "and it really changes the image".
    expect(pngA.equals(pngB)).toBe(false);
  });
});

describe('generateCertificateQrPng — exact payload passed to qrcode', () => {
  it('calls qrcode.toBuffer with the exact verify URL for the code', async () => {
    const qrcodeModule = await import('qrcode');
    const spy = vi.spyOn(qrcodeModule.default, 'toBuffer');

    await generateCertificateQrPng('K7H2M9QX4T3B');

    expect(spy).toHaveBeenCalledWith(
      'https://knowhub.app/verify/K7H2M9QX4T3B',
      expect.objectContaining({ type: 'png' }),
    );
    spy.mockRestore();
  });
});
