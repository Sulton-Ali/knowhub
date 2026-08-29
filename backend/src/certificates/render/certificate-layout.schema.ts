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

/**
 * A4 landscape only (`docs` design note default) — the one page size this MVP schema
 * offers. Points: 841.89 x 595.28 at 72 dpi, rounded to the whole-point values pdf-lib
 * examples commonly use (`842 x 595`); a fraction of a point has no visible effect.
 * Declared before the field/QR schemas below so their own `x`/`y` bounds can reference it.
 */
export const CERTIFICATE_PAGE_SIZE_A4_LANDSCAPE: readonly [number, number] = [842, 595];
const [PAGE_WIDTH, PAGE_HEIGHT] = CERTIFICATE_PAGE_SIZE_A4_LANDSCAPE;

/** 0–1 RGB triple (pdf-lib's own `rgb()` range), defaulting to black. */
const layoutColorSchema = z.tuple([
  z.number().min(0).max(1),
  z.number().min(0).max(1),
  z.number().min(0).max(1),
]);

/**
 * Field/QR position bounds (T8 fix-pass MINOR 7) — no admin authoring UI exists yet
 * (this file's own header), so nothing but a developer writes a layout row today, but a
 * malformed one must still fail loudly at read time rather than draw off the page. `x`/`y`
 * are clamped to the page box itself, not "page box minus the field's own width" — pdf-lib
 * has no notion of a field's rendered width at schema-validation time (that depends on the
 * font and the text drawn into it, resolved later at render time), so this bound only
 * catches the unambiguous case: a coordinate that is negative or already past the page
 * edge before a single glyph is drawn.
 */
const layoutXSchema = z.number().min(0).max(PAGE_WIDTH);
const layoutYSchema = z.number().min(0).max(PAGE_HEIGHT);

/** A sane font-size range — large enough for a certificate title, small enough that a
 * degenerate value (e.g. `0.5` or `10000`) is rejected rather than silently drawn. */
const layoutFontSizeSchema = z.number().min(6).max(96);

const layoutFieldSchema = z.object({
  x: layoutXSchema,
  y: layoutYSchema,
  fontSize: layoutFontSizeSchema,
  bold: z.boolean().default(false),
  color: layoutColorSchema.default([0, 0, 0]),
});

export type CertificateLayoutField = z.infer<typeof layoutFieldSchema>;

/** `size` floors at 60pt — the smallest edge length most phone scanners can still read
 * reliably at arm's length (T8 fix-pass MINOR 7's own stated example). */
const layoutQrSchema = z.object({
  x: layoutXSchema,
  y: layoutYSchema,
  size: z.number().min(60),
});

export type CertificateLayoutQr = z.infer<typeof layoutQrSchema>;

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
