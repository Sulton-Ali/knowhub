import { z } from 'zod';

/**
 * `certificate_templates.layout` (jsonb, `docs/04-DATA-MODEL.md` § 8) validated at READ
 * time by the render worker — the same "Zod at read time, not a DB constraint" shape
 * `badges.rule` uses (`seed-badges.ts`'s own header, `04-DATA-MODEL.md` § 8's "Badge rule
 * types" note). An owner-approved MINIMAL design (this task's own instructions): one page
 * size, six fixed named text fields, one QR box. No admin authoring UI exists yet
 * (`docs/06-ROADMAP.md` Phase 6's separate "`certificate_templates` — PDF layout and admin
 * beyond the Phase 4 stub" line is NOT this task), so nothing constructs a layout other
 * than `DEFAULT_SYSTEM_CERTIFICATE_LAYOUT` below today — the schema exists so the render
 * worker never trusts an unvalidated jsonb blob, not to serve a template editor.
 *
 * Units are PDF points (1/72 inch), origin bottom-left — pdf-lib's own coordinate system,
 * so a layout's `x`/`y` map directly onto `page.drawText({ x, y })` with no translation.
 */

/** 0–1 RGB triple (pdf-lib's own `rgb()` range), defaulting to black. */
const layoutColorSchema = z.tuple([
  z.number().min(0).max(1),
  z.number().min(0).max(1),
  z.number().min(0).max(1),
]);

const layoutFieldSchema = z.object({
  x: z.number(),
  y: z.number(),
  fontSize: z.number().positive(),
  bold: z.boolean().default(false),
  color: layoutColorSchema.default([0, 0, 0]),
});

export type CertificateLayoutField = z.infer<typeof layoutFieldSchema>;

const layoutQrSchema = z.object({
  x: z.number(),
  y: z.number(),
  size: z.number().positive(),
});

export type CertificateLayoutQr = z.infer<typeof layoutQrSchema>;

/**
 * A4 landscape only (`docs` design note default) — the one page size this MVP schema
 * offers. Points: 841.89 x 595.28 at 72 dpi, rounded to the whole-point values pdf-lib
 * examples commonly use (`842 x 595`); a fraction of a point has no visible effect.
 */
export const CERTIFICATE_PAGE_SIZE_A4_LANDSCAPE: readonly [number, number] = [842, 595];

export const certificateLayoutSchema = z.object({
  pageSize: z.literal('a4-landscape').default('a4-landscape'),
  fields: z.object({
    holderName: layoutFieldSchema,
    title: layoutFieldSchema,
    issuerName: layoutFieldSchema,
    scoreLine: layoutFieldSchema,
    dateLine: layoutFieldSchema,
    codeLine: layoutFieldSchema,
  }),
  qr: layoutQrSchema,
});

export type CertificateLayout = z.infer<typeof certificateLayoutSchema>;

/**
 * The system default's own layout (`seed-certificate-template.ts`). Deliberately clean —
 * no `backgroundMediaId` (this task's design note: "keep the default clean, drawn
 * programmatically: border + layout only"). Field positions are laid out top-to-bottom on
 * an 842x595 landscape page (y grows upward): title near the top, holder name large and
 * centred-ish below it, issuer/score/date as a smaller line near the bottom, the code and
 * QR box in the bottom-right corner (the printable, hand-check corner of a certificate).
 */
export const DEFAULT_SYSTEM_CERTIFICATE_LAYOUT: CertificateLayout = {
  pageSize: 'a4-landscape',
  fields: {
    title: { x: 80, y: 430, fontSize: 20, bold: true, color: [0.1, 0.1, 0.35] },
    holderName: { x: 80, y: 360, fontSize: 34, bold: true, color: [0, 0, 0] },
    issuerName: { x: 80, y: 140, fontSize: 12, bold: false, color: [0.2, 0.2, 0.2] },
    scoreLine: { x: 80, y: 120, fontSize: 12, bold: false, color: [0.2, 0.2, 0.2] },
    dateLine: { x: 80, y: 100, fontSize: 12, bold: false, color: [0.2, 0.2, 0.2] },
    codeLine: { x: 80, y: 60, fontSize: 10, bold: false, color: [0.4, 0.4, 0.4] },
  },
  qr: { x: 700, y: 60, size: 110 },
};
