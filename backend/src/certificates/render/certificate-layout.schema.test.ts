import { describe, expect, it } from 'vitest';

import {
  CERTIFICATE_PAGE_SIZE_A4_LANDSCAPE,
  DEFAULT_SYSTEM_CERTIFICATE_LAYOUT,
  certificateLayoutSchema,
} from './certificate-layout.schema';

const [PAGE_WIDTH, PAGE_HEIGHT] = CERTIFICATE_PAGE_SIZE_A4_LANDSCAPE;

/** A layout where every field/QR value is comfortably inside every bound this schema
 * enforces — the baseline every "rejects ONE bad value" test below mutates a single field
 * of, so a rejection is provably caused by the value under test, not an incidental one. */
function validLayout(overrides?: {
  field?: Partial<{ x: number; y: number; fontSize: number; color: [number, number, number] }>;
  qr?: Partial<{ x: number; y: number; size: number }>;
  pageSize?: string;
}): unknown {
  const field = { x: 100, y: 100, fontSize: 10, ...overrides?.field };
  return {
    ...(overrides?.pageSize !== undefined ? { pageSize: overrides.pageSize } : {}),
    fields: {
      holderName: field,
      title: { x: 0, y: 0, fontSize: 10 },
      issuerName: { x: 0, y: 0, fontSize: 10 },
      scoreLine: { x: 0, y: 0, fontSize: 10 },
      dateLine: { x: 0, y: 0, fontSize: 10 },
      codeLine: { x: 0, y: 0, fontSize: 10 },
    },
    qr: { x: 100, y: 100, size: 100, ...overrides?.qr },
  };
}

describe('certificateLayoutSchema', () => {
  it('parses the system default layout unchanged', () => {
    const parsed = certificateLayoutSchema.parse(DEFAULT_SYSTEM_CERTIFICATE_LAYOUT);
    expect(parsed.pageSize).toBe('a4-landscape');
    expect(parsed.fields.holderName.fontSize).toBe(34);
    expect(parsed.qr.size).toBe(110);
  });

  it('defaults pageSize, bold and color when omitted', () => {
    const parsed = certificateLayoutSchema.parse(validLayout());
    expect(parsed.pageSize).toBe('a4-landscape');
    expect(parsed.fields.holderName.bold).toBe(false);
    expect(parsed.fields.holderName.color).toEqual([0, 0, 0]);
  });

  it('rejects a missing field (e.g. a legacy `{}` stub row)', () => {
    expect(() => certificateLayoutSchema.parse({})).toThrow();
  });

  it('rejects a color component outside 0..1', () => {
    expect(() =>
      certificateLayoutSchema.parse(validLayout({ field: { color: [2, 0, 0] } })),
    ).toThrow();
  });

  it('rejects a non-positive fontSize', () => {
    expect(() => certificateLayoutSchema.parse(validLayout({ field: { fontSize: 0 } }))).toThrow();
  });

  it('rejects a fontSize above the sane-range ceiling', () => {
    expect(() => certificateLayoutSchema.parse(validLayout({ field: { fontSize: 97 } }))).toThrow();
  });

  it('accepts a fontSize at the sane-range floor and ceiling', () => {
    expect(() =>
      certificateLayoutSchema.parse(validLayout({ field: { fontSize: 6 } })),
    ).not.toThrow();
    expect(() =>
      certificateLayoutSchema.parse(validLayout({ field: { fontSize: 96 } })),
    ).not.toThrow();
  });

  it('rejects a pageSize other than a4-landscape', () => {
    expect(() =>
      certificateLayoutSchema.parse(validLayout({ pageSize: 'letter-portrait' })),
    ).toThrow();
  });

  it('rejects a negative field x/y', () => {
    expect(() => certificateLayoutSchema.parse(validLayout({ field: { x: -1 } }))).toThrow();
    expect(() => certificateLayoutSchema.parse(validLayout({ field: { y: -1 } }))).toThrow();
  });

  it('rejects a field x/y past the page box', () => {
    expect(() =>
      certificateLayoutSchema.parse(validLayout({ field: { x: PAGE_WIDTH + 1 } })),
    ).toThrow();
    expect(() =>
      certificateLayoutSchema.parse(validLayout({ field: { y: PAGE_HEIGHT + 1 } })),
    ).toThrow();
  });

  it('accepts a field x/y exactly at the page box edge', () => {
    expect(() =>
      certificateLayoutSchema.parse(validLayout({ field: { x: PAGE_WIDTH, y: PAGE_HEIGHT } })),
    ).not.toThrow();
  });

  it('rejects a QR x/y past the page box', () => {
    expect(() =>
      certificateLayoutSchema.parse(validLayout({ qr: { x: PAGE_WIDTH + 1 } })),
    ).toThrow();
  });

  it('rejects a QR size below the minimum scannable size (60pt)', () => {
    expect(() => certificateLayoutSchema.parse(validLayout({ qr: { size: 59 } }))).toThrow();
  });

  it('accepts a QR size at exactly the minimum scannable size', () => {
    expect(() => certificateLayoutSchema.parse(validLayout({ qr: { size: 60 } }))).not.toThrow();
  });
});
