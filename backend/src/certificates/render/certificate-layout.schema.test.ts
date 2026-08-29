import { describe, expect, it } from 'vitest';

import {
  DEFAULT_SYSTEM_CERTIFICATE_LAYOUT,
  certificateLayoutSchema,
} from './certificate-layout.schema';

describe('certificateLayoutSchema', () => {
  it('parses the system default layout unchanged', () => {
    const parsed = certificateLayoutSchema.parse(DEFAULT_SYSTEM_CERTIFICATE_LAYOUT);
    expect(parsed.pageSize).toBe('a4-landscape');
    expect(parsed.fields.holderName.fontSize).toBe(34);
    expect(parsed.qr.size).toBe(110);
  });

  it('defaults pageSize, bold and color when omitted', () => {
    const parsed = certificateLayoutSchema.parse({
      fields: {
        holderName: { x: 0, y: 0, fontSize: 10 },
        title: { x: 0, y: 0, fontSize: 10 },
        issuerName: { x: 0, y: 0, fontSize: 10 },
        scoreLine: { x: 0, y: 0, fontSize: 10 },
        dateLine: { x: 0, y: 0, fontSize: 10 },
        codeLine: { x: 0, y: 0, fontSize: 10 },
      },
      qr: { x: 0, y: 0, size: 10 },
    });
    expect(parsed.pageSize).toBe('a4-landscape');
    expect(parsed.fields.holderName.bold).toBe(false);
    expect(parsed.fields.holderName.color).toEqual([0, 0, 0]);
  });

  it('rejects a missing field (e.g. a legacy `{}` stub row)', () => {
    expect(() => certificateLayoutSchema.parse({})).toThrow();
  });

  it('rejects a color component outside 0..1', () => {
    expect(() =>
      certificateLayoutSchema.parse({
        fields: {
          holderName: { x: 0, y: 0, fontSize: 10, color: [2, 0, 0] },
          title: { x: 0, y: 0, fontSize: 10 },
          issuerName: { x: 0, y: 0, fontSize: 10 },
          scoreLine: { x: 0, y: 0, fontSize: 10 },
          dateLine: { x: 0, y: 0, fontSize: 10 },
          codeLine: { x: 0, y: 0, fontSize: 10 },
        },
        qr: { x: 0, y: 0, size: 10 },
      }),
    ).toThrow();
  });

  it('rejects a non-positive fontSize', () => {
    expect(() =>
      certificateLayoutSchema.parse({
        fields: {
          holderName: { x: 0, y: 0, fontSize: 0 },
          title: { x: 0, y: 0, fontSize: 10 },
          issuerName: { x: 0, y: 0, fontSize: 10 },
          scoreLine: { x: 0, y: 0, fontSize: 10 },
          dateLine: { x: 0, y: 0, fontSize: 10 },
          codeLine: { x: 0, y: 0, fontSize: 10 },
        },
        qr: { x: 0, y: 0, size: 10 },
      }),
    ).toThrow();
  });

  it('rejects a pageSize other than a4-landscape', () => {
    expect(() =>
      certificateLayoutSchema.parse({
        pageSize: 'letter-portrait',
        fields: {
          holderName: { x: 0, y: 0, fontSize: 10 },
          title: { x: 0, y: 0, fontSize: 10 },
          issuerName: { x: 0, y: 0, fontSize: 10 },
          scoreLine: { x: 0, y: 0, fontSize: 10 },
          dateLine: { x: 0, y: 0, fontSize: 10 },
          codeLine: { x: 0, y: 0, fontSize: 10 },
        },
        qr: { x: 0, y: 0, size: 10 },
      }),
    ).toThrow();
  });
});
