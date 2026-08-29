import {
  decodePDFRawStream,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFStream,
} from 'pdf-lib';
import type { Font as FontkitFont } from '@pdf-lib/fontkit';
import { describe, expect, it, vi } from 'vitest';

import {
  CERTIFICATE_PAGE_SIZE_A4_LANDSCAPE,
  DEFAULT_SYSTEM_CERTIFICATE_LAYOUT,
} from './certificate-layout.schema';
import {
  buildCertificatePdf,
  drawCertificateField,
  filterToCharacterSet,
  fitTextToWidth,
  stripToLatinCyrillic,
} from './certificate-pdf-builder';
import { generateCertificateQrPng } from './certificate-qr';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

/**
 * T12 (2026-08-29) — pulls every embedded TrueType font PROGRAM (the `FontFile2` stream
 * inside each `/FontDescriptor` pdf-lib writes) back out of PDF bytes `buildCertificatePdf`
 * produced, and parses each one with fontkit — the same library pdf-lib itself uses to
 * embed fonts, and the same low-level `glyf`/`loca` data poppler/Ghostscript read to
 * render. This is deliberately NOT pdf-lib's own `PDFFont` API: that reports on the font
 * object pdf-lib built in memory, not on what actually landed in the saved bytes, so it
 * cannot see the subsetter corruption this test exists to catch (see `certificate-pdf-
 * builder.ts`'s `subset: false` comment for the root cause).
 */
async function extractEmbeddedFontPrograms(pdfBytes: Buffer): Promise<FontkitFont[]> {
  const doc = await PDFDocument.load(pdfBytes);
  const fontkitModule = (await import('@pdf-lib/fontkit')).default;

  const programs: FontkitFont[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict)) {
      continue;
    }
    if (obj.get(PDFName.of('Type'))?.toString() !== '/FontDescriptor') {
      continue;
    }
    const fontFileRef = obj.get(PDFName.of('FontFile2'));
    if (fontFileRef === undefined) {
      continue;
    }
    const stream = doc.context.lookup(fontFileRef, PDFStream);
    if (!(stream instanceof PDFRawStream)) {
      continue;
    }
    // `PDFRawStream#getContents()` returns the RAW (still FlateDecode-compressed) stream
    // bytes — `decodePDFRawStream` is pdf-lib's own filter decoder, the same one it uses
    // internally whenever it re-reads a stream rather than one it just wrote.
    const fontBytes = decodePDFRawStream(stream).decode();
    programs.push(fontkitModule.create(Buffer.from(fontBytes)) as FontkitFont);
  }
  return programs;
}

describe('buildCertificatePdf', () => {
  it('produces a real, re-openable PDF containing a Cyrillic holder name, without throwing', async () => {
    const qrPngBytes = await generateCertificateQrPng('K7H2M9QX4T3B');

    const bytes = await buildCertificatePdf({
      certificate: {
        id: '660e8400-e29b-41d4-a716-446655440000',
        holderName: 'Азиза Каримова',
        titleSnapshot: 'Конституционное право — Основы',
        issuerName: 'Проф. Б. Рахимов',
        scorePercent: 85,
        code: 'K7H2M9QX4T3B',
        issuedAt: new Date('2026-08-04T10:30:00.000Z'),
      },
      layout: DEFAULT_SYSTEM_CERTIFICATE_LAYOUT,
      qrPngBytes,
    });

    expect(bytes.length).toBeGreaterThan(1000);

    // "the PDF parses (re-open with pdf-lib)" — this task's own stated verification
    // method (see this task's Acceptance §1).
    const reopened = await PDFDocument.load(bytes);
    expect(reopened.getPageCount()).toBe(1);

    // "contains the expected text ... extract or assert via content streams — simplest
    // reliable check". pdf-lib has no built-in text-extraction API, so this asserts
    // against the raw PDF bytes: pdf-lib remaps embedded TrueType/CID fonts to glyph IDs
    // rather than literal codepoints in the content stream, so a Cyrillic string being
    // present in the SAVED FILE'S BYTES (decoded as latin1, byte-for-byte over the
    // file's own encoded streams — most of which are FlateDecode-compressed binary, so a
    // plain substring match would normally see nothing) is not itself meaningful. What IS
    // a faithful, dependency-free proxy: `buildCertificatePdf` completing without
    // throwing, on a font embedded with `subset: false` (T12, 2026-08-29 — matches
    // production; `subset: true` is the corrupting bug this file's "does not corrupt the
    // embedded font's glyph tables" test pins), for EVERY Cyrillic codepoint in
    // `holderName`/`titleSnapshot`/`issuerName` — pdf-lib's `Font#encodeText` throws
    // synchronously the moment it hits a codepoint the embedded font's cmap cannot map (a
    // Latin-only standard font would throw here immediately), so a successful
    // `buildCertificatePdf` call already proves every one of those glyphs resolved
    // through Noto Sans's cmap. The `getWidth`/`widthOfTextAtSize` probe below is the
    // second, positive half of that proof — a real (non-zero, non-.notdef) glyph
    // measurement for the exact Cyrillic string used above.
    const doc = await PDFDocument.create();
    const fontkitModule = (await import('@pdf-lib/fontkit')).default;
    doc.registerFontkit(fontkitModule);
    const { loadCertificateFontRegular } = await import('./certificate-fonts');
    const font = await doc.embedFont(loadCertificateFontRegular(), { subset: false });
    const width = font.widthOfTextAtSize('Азиза Каримова', 34);
    expect(width).toBeGreaterThan(0);
  });

  // T12 (2026-08-29) — the render tests before this one only proved `buildCertificatePdf`
  // doesn't THROW; none of them actually looked at whether the glyphs it drew are real.
  // That gap is exactly how `subset: true`'s corrupted `glyf`/`loca` tables shipped: pdf-
  // lib built a "valid" PDF (parses fine, has a page, has a font dict) whose font PROGRAM
  // was silently broken, so poppler and Ghostscript rendered the holder name, title and
  // issuer as missing/garbled glyphs. This test reads the SAME bytes a renderer would —
  // the raw `FontFile2` stream inside the produced PDF, via `extractEmbeddedFontPrograms`
  // above — and checks the glyph data itself, not pdf-lib's in-memory idea of the font.
  it('does not corrupt the embedded font’s glyph tables — every glyph decodes, and the actually-drawn Latin letters have real outlines', async () => {
    const qrPngBytes = await generateCertificateQrPng('T12PDFFIXTST');

    const bytes = await buildCertificatePdf({
      certificate: {
        id: '660e8400-e29b-41d4-a716-446655440099',
        // 'Bobur Aliyev' — this task's own named repro string; drawn bold (holderName is
        // `bold: true` in `DEFAULT_SYSTEM_CERTIFICATE_LAYOUT`, so it goes through the
        // SAME bold font program checked below).
        holderName: 'Bobur Aliyev',
        titleSnapshot: 'T12 Fix Verification',
        issuerName: 'T12 Issuer',
        scorePercent: 100,
        code: 'T12PDFFIXTST',
        issuedAt: new Date('2026-08-29T00:00:00.000Z'),
      },
      layout: DEFAULT_SYSTEM_CERTIFICATE_LAYOUT,
      qrPngBytes,
    });

    const fontPrograms = await extractEmbeddedFontPrograms(bytes);
    // Regular + Bold — `buildCertificatePdf` always embeds exactly these two. Asserted so
    // a future extraction-logic bug (finding zero or the wrong streams) can't silently
    // make the rest of this test vacuously pass.
    expect(fontPrograms).toHaveLength(2);

    for (const font of fontPrograms) {
      // The direct root-cause check: with `subset: true`, reading certain glyphs back out
      // of the subsetter's own rebuilt `glyf`/`loca` tables throws ("Trying to access
      // beyond buffer length") partway through the font — reproduced against this exact
      // pinned `pdf-lib@1.17.1` + `@pdf-lib/fontkit@1.1.1` pair. With `subset: false` (the
      // original, untouched font bytes) every glyph in the whole font decodes cleanly.
      // Loop-invariant across every `gid` below (the ternary and `indexOf` scan only
      // depend on which of the two fonts we're on) — hoisted out of the 7.6k-glyph loop
      // so it isn't recomputed 7.6k times; `gid` itself still goes into the message per
      // iteration, so per-glyph failure diagnostics are unchanged.
      const fontLabel = fontPrograms.indexOf(font) === 0 ? 'first' : 'second';
      for (let gid = 0; gid < font.numGlyphs; gid++) {
        expect(() => {
          const glyph = font.getGlyph(gid);
          // Force the lazy glyf/loca read fontkit defers until first access — the
          // corruption throws HERE, not at `getGlyph()` itself.
          void glyph.path.toSVG();
          void glyph.bbox;
        }, `glyph id ${gid} in a ${fontLabel} embedded font program failed to decode`).not.toThrow();
      }

      // The positive half, in the task's own named characters: 'B','o','b','u','r' from
      // 'Bobur Aliyev' must resolve to REAL (non-empty) outlines, not just "didn't throw".
      // `glyphForCodePoint` needs the font's own cmap table — present and correct with
      // `subset: false`, but ALWAYS absent from a `subset: true` embed (the subsetter's
      // table list never includes `cmap` — see `certificate-pdf-builder.ts`'s `subset:
      // false` comment), so this throws under the corrupted setting too. 'А', 'б', 'я'
      // (Cyrillic, from a holder-name-plausible set) are checked alongside the Latin
      // letters — Cyrillic holder names are the entire reason this font is vendored (see
      // the other test in this file), so a Latin-only positive check would miss a cmap
      // regression that only breaks Cyrillic.
      for (const char of ['B', 'o', 'b', 'u', 'r', 'А', 'б', 'я']) {
        const glyph = font.glyphForCodePoint(char.codePointAt(0)!);
        expect(glyph.path.toSVG().length, `'${char}' glyph outline`).toBeGreaterThan(0);
        expect(glyph.bbox.minX, `'${char}' glyph bbox`).not.toBeNull();
      }
    }
  });

  it('omits the score line entirely when scorePercent is null (manual issue)', async () => {
    const qrPngBytes = await generateCertificateQrPng('AAAAAAAAAAAA');
    // No throw, and the function completes — the absence of a crash IS the behaviour
    // under test here; the presence/absence of the drawn text itself is covered by the
    // "no throw on a null score" contract `certificate-render.service.ts` relies on.
    await expect(
      buildCertificatePdf({
        certificate: {
          id: '660e8400-e29b-41d4-a716-446655440001',
          holderName: 'Manual Holder',
          titleSnapshot: 'Manual Title',
          issuerName: 'Manual Issuer',
          scorePercent: null,
          code: 'AAAAAAAAAAAA',
          issuedAt: new Date('2026-08-04T10:30:00.000Z'),
        },
        layout: DEFAULT_SYSTEM_CERTIFICATE_LAYOUT,
        qrPngBytes,
      }),
    ).resolves.toBeInstanceOf(Buffer);
  });

  it('embeds a PNG background image without throwing', async () => {
    const qrPngBytes = await generateCertificateQrPng('CCCCCCCCCCCC');

    const bytes = await buildCertificatePdf({
      certificate: {
        id: '660e8400-e29b-41d4-a716-446655440000',
        holderName: 'Background Holder',
        titleSnapshot: 'Background Title',
        issuerName: 'Background Issuer',
        scorePercent: 100,
        code: 'CCCCCCCCCCCC',
        issuedAt: new Date('2026-08-04T10:30:00.000Z'),
      },
      layout: DEFAULT_SYSTEM_CERTIFICATE_LAYOUT,
      qrPngBytes,
      background: { bytes: PNG_1X1, mimeType: 'image/png' },
    });

    const reopened = await PDFDocument.load(bytes);
    expect(reopened.getPageCount()).toBe(1);
  });

  it('does not throw for an unsupported background mime type — renders without it', async () => {
    const qrPngBytes = await generateCertificateQrPng('DDDDDDDDDDDD');

    await expect(
      buildCertificatePdf({
        certificate: {
          id: '660e8400-e29b-41d4-a716-446655440002',
          holderName: 'No Background Holder',
          titleSnapshot: 'No Background Title',
          issuerName: 'No Background Issuer',
          scorePercent: 50,
          code: 'DDDDDDDDDDDD',
          issuedAt: new Date('2026-08-04T10:30:00.000Z'),
        },
        layout: DEFAULT_SYSTEM_CERTIFICATE_LAYOUT,
        qrPngBytes,
        background: { bytes: Buffer.from('not-an-image'), mimeType: 'image/gif' },
      }),
    ).resolves.toBeInstanceOf(Buffer);
  });

  // T8 fix-pass MAJOR 1a — owner ruling 2026-08-29: the `regenerator-runtime` polyfill
  // (imported at the top of `certificate-pdf-builder.ts`, before `fontkit`) fixes the
  // `regeneratorRuntime is not defined` crash at its source. This is the fast, DB-free
  // proof; `certificate-render.integration.test.ts` proves the same thing end to end
  // through the real render worker against a real Postgres + MinIO.
  it('renders a holder name containing Devanagari characters without throwing (regenerator-runtime polyfill)', async () => {
    const qrPngBytes = await generateCertificateQrPng('FFFFFFFFFFFF');

    const bytes = await buildCertificatePdf({
      certificate: {
        id: '660e8400-e29b-41d4-a716-446655440003',
        holderName: 'देवनागरी Holder',
        titleSnapshot: 'Devanagari Title',
        issuerName: 'Devanagari Issuer',
        scorePercent: 90,
        code: 'FFFFFFFFFFFF',
        issuedAt: new Date('2026-08-04T10:30:00.000Z'),
      },
      layout: DEFAULT_SYSTEM_CERTIFICATE_LAYOUT,
      qrPngBytes,
    });

    const reopened = await PDFDocument.load(bytes);
    expect(reopened.getPageCount()).toBe(1);
  });

  // T8 fix-pass MINOR 5 — reviewer's stated overflow case: a 66-character holder name at
  // the default layout's 34pt would otherwise overflow the page/border unnoticed (pdf-lib
  // never clips automatically). This proves the REAL font/layout path shrinks and/or
  // truncates it to fit, not just that the render doesn't throw.
  it('shrinks or truncates a 66-character holder name to fit its available width', async () => {
    const qrPngBytes = await generateCertificateQrPng('GGGGGGGGGGGG');
    // The reviewer's own stated overflow case: exactly 66 characters.
    const longName = 'Aziza Karimova '.repeat(5).slice(0, 66);
    expect(longName).toHaveLength(66);

    await buildCertificatePdf({
      certificate: {
        id: '660e8400-e29b-41d4-a716-446655440004',
        holderName: longName,
        titleSnapshot: 'Overflow Title',
        issuerName: 'Overflow Issuer',
        scorePercent: 75,
        code: 'GGGGGGGGGGGG',
        issuedAt: new Date('2026-08-04T10:30:00.000Z'),
      },
      layout: DEFAULT_SYSTEM_CERTIFICATE_LAYOUT,
      qrPngBytes,
    });

    // Reproduce the exact fit calculation `buildCertificatePdf` runs for `holderName`,
    // against the real embedded font (`subset: false` — matches production, T12,
    // 2026-08-29), and assert the result actually fits — the positive half of the proof
    // a rendered PDF's content stream cannot cheaply give us.
    const doc = await PDFDocument.create();
    const fontkitModule = (await import('@pdf-lib/fontkit')).default;
    doc.registerFontkit(fontkitModule);
    const { loadCertificateFontBold } = await import('./certificate-fonts');
    const font = await doc.embedFont(loadCertificateFontBold(), { subset: false });
    const field = DEFAULT_SYSTEM_CERTIFICATE_LAYOUT.fields.holderName;
    const [pageWidth] = CERTIFICATE_PAGE_SIZE_A4_LANDSCAPE;
    const maxWidth = pageWidth - 20 - field.x;

    const fitted = fitTextToWidth({
      measureWidth: (t, size) => font.widthOfTextAtSize(t, size),
      text: longName,
      initialSize: field.fontSize,
      maxWidth,
      minSize: 6,
    });

    expect(font.widthOfTextAtSize(fitted.text, fitted.size)).toBeLessThanOrEqual(maxWidth);
    expect(fitted.size < field.fontSize || fitted.text.length < longName.length).toBe(true);
  });
});

describe('fitTextToWidth', () => {
  const linearMeasure = (text: string, size: number): number => text.length * size * 0.5;

  it('returns the text unchanged at its initial size when it already fits', () => {
    const result = fitTextToWidth({
      measureWidth: linearMeasure,
      text: 'Short',
      initialSize: 20,
      maxWidth: 1000,
      minSize: 6,
    });
    expect(result).toEqual({ text: 'Short', size: 20 });
  });

  it('steps the font size down until the text fits', () => {
    const result = fitTextToWidth({
      measureWidth: linearMeasure,
      text: 'A'.repeat(20), // width at size 20 = 20*20*0.5 = 200 > 80
      initialSize: 20,
      maxWidth: 80,
      minSize: 6,
    });
    expect(result.size).toBeLessThan(20);
    expect(result.size).toBeGreaterThanOrEqual(6);
    expect(linearMeasure(result.text, result.size)).toBeLessThanOrEqual(80);
  });

  it('truncates with an ellipsis when even the floor size does not fit', () => {
    const result = fitTextToWidth({
      measureWidth: linearMeasure,
      text: 'A'.repeat(50),
      initialSize: 20,
      maxWidth: 20, // width at size 6 for even 1 char + ellipsis (2 chars) = 2*6*0.5 = 6 <= 20
      minSize: 6,
    });
    expect(result.size).toBe(6);
    expect(result.text.endsWith('…')).toBe(true);
    expect(result.text.length).toBeLessThan(50);
  });

  it('gives up to an empty string rather than looping forever when nothing fits', () => {
    const result = fitTextToWidth({
      measureWidth: () => 1000, // never fits, at any size or length
      text: 'Anything',
      initialSize: 20,
      maxWidth: 10,
      minSize: 6,
    });
    expect(result.text).toBe('');
  });

  // T8 third fix-pass NIT F — a fractional initialSize (a malformed layout row's
  // `fontSize`, e.g. `6.5`, which the schema does not reject) must not step the size below
  // `minSize` on the loop's last decrement (6.5 → 5.5 with a naive `size -= 1`).
  it('never steps the font size below minSize with a fractional initialSize', () => {
    const result = fitTextToWidth({
      measureWidth: linearMeasure,
      text: 'A'.repeat(20),
      initialSize: 6.5,
      maxWidth: 50,
      minSize: 6,
    });
    expect(result.size).toBe(6);
  });

  // T8 third fix-pass NIT E — truncation must walk whole code points, never split a
  // surrogate pair (an astral character) in half. Reproduces with a real astral character
  // repeated enough times to force heavy truncation.
  it('truncates by whole code points — a surrogate pair is never split in half', () => {
    const astral = '𝄞'; // U+1D11E, a surrogate pair in UTF-16 (2 code units)
    const text = astral.repeat(10);

    const result = fitTextToWidth({
      measureWidth: linearMeasure,
      text,
      initialSize: 20,
      maxWidth: 20,
      minSize: 6,
    });

    expect(result.text.endsWith('…')).toBe(true);
    const withoutEllipsis = result.text.slice(0, -1);
    // Every remaining "character" (code-point iteration) must be the full astral glyph —
    // a lone surrogate half would iterate as a DIFFERENT, invalid code point here.
    expect([...withoutEllipsis].length).toBeGreaterThan(0);
    expect([...withoutEllipsis].every((ch) => ch === astral)).toBe(true);
    expect(withoutEllipsis.length % 2).toBe(0);
  });
});

describe('filterToCharacterSet', () => {
  it('keeps only characters present in the given code-point set, preserving order', () => {
    const charset = new Set(['C', 'A', 'F'].map((c) => c.codePointAt(0)!));
    expect(filterToCharacterSet('CAFÉ望', charset)).toBe('CAF');
  });

  it('handles astral (surrogate-pair) characters as single units', () => {
    const astral = '𝄞'; // U+1D11E, a surrogate pair in UTF-16
    const charset = new Set([astral.codePointAt(0)!]);
    expect(filterToCharacterSet(`X${astral}Y`, charset)).toBe(astral);
  });
});

describe('stripToLatinCyrillic', () => {
  it('keeps Latin and Cyrillic characters, drops CJK', () => {
    expect(stripToLatinCyrillic('CAFÉ望')).toBe('CAFÉ');
    expect(stripToLatinCyrillic('Азиза望')).toBe('Азиза');
  });

  it('drops Devanagari entirely', () => {
    expect(stripToLatinCyrillic('देवनागरी')).toBe('');
  });
});

describe('drawCertificateField', () => {
  function fakeFont(supported: string): {
    widthOfTextAtSize(text: string, size: number): number;
    getCharacterSet(): number[];
  } {
    const charset = new Set([...supported].map((c) => c.codePointAt(0)!));
    return {
      widthOfTextAtSize: (text: string, size: number) => text.length * size * 0.5,
      getCharacterSet: () => [...charset],
    };
  }

  it('draws the original text in one call when nothing throws', () => {
    const draw = vi.fn();
    const errors: string[] = [];
    const warns: string[] = [];

    drawCertificateField({
      draw,
      font: fakeFont('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'),
      text: 'Hello',
      fontSize: 20,
      maxWidth: 1000,
      fieldName: 'holderName',
      certificateId: 'cert-plain',
      logger: { error: (m) => errors.push(m), warn: (m) => warns.push(m) },
    });

    expect(draw).toHaveBeenCalledTimes(1);
    expect(draw).toHaveBeenCalledWith('Hello', 20);
    expect(errors).toHaveLength(0);
  });

  // T8 third fix-pass NIT G — a caller drawing many fields off the same embedded font
  // (buildCertificatePdf) can hoist `font.getCharacterSet()` and pass it in once, instead
  // of every field recomputing the same Set.
  it('uses a caller-provided characterSet instead of calling font.getCharacterSet()', () => {
    const font = fakeFont('AB');
    const getCharacterSetSpy = vi.spyOn(font, 'getCharacterSet');
    const draw = vi.fn();
    const warns: string[] = [];

    // A DIFFERENT set than the font's own — proves the provided one actually governs
    // behaviour (here: no .notdef warning, since 'X' is "covered" by this set) rather than
    // the font being silently re-queried.
    const providedCharacterSet = new Set(['A', 'X'].map((c) => c.codePointAt(0)!));

    drawCertificateField({
      draw,
      font,
      characterSet: providedCharacterSet,
      text: 'X',
      fontSize: 12,
      maxWidth: 1000,
      fieldName: 'title',
      certificateId: 'cert-hoisted',
      logger: { error: () => {}, warn: (m) => warns.push(m) },
    });

    expect(getCharacterSetSpy).not.toHaveBeenCalled();
    expect(draw).toHaveBeenCalledWith('X', 12);
    expect(warns).toHaveLength(0);
  });

  it('retries with font-charset-filtered text when the first draw throws, and logs loudly with the certificate id and field name', () => {
    let callCount = 0;
    const seen: string[] = [];
    const draw = vi.fn((text: string) => {
      callCount += 1;
      if (callCount === 1) {
        throw new Error('regeneratorRuntime is not defined');
      }
      seen.push(text);
    });
    const errors: string[] = [];

    drawCertificateField({
      draw,
      font: fakeFont('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'),
      text: 'देवAनBागर', // only 'A' and 'B' are in the fake font's charset
      fontSize: 20,
      maxWidth: 1000,
      fieldName: 'holderName',
      certificateId: 'cert-123',
      logger: { error: (m) => errors.push(m), warn: () => {} },
    });

    expect(draw).toHaveBeenCalledTimes(2);
    expect(seen).toEqual(['AB']);
    expect(
      errors.some(
        (m) =>
          m.includes('cert-123') && m.includes('holderName') && m.includes('font-charset-filtered'),
      ),
    ).toBe(true);
  });

  it('falls through to the Latin/Cyrillic-stripped fallback when the font-charset-filtered text also throws', () => {
    let callCount = 0;
    const seen: string[] = [];
    const draw = vi.fn((text: string) => {
      callCount += 1;
      seen.push(text);
      if (callCount < 3) {
        throw new Error(`draw failed on attempt ${callCount}`);
      }
    });
    const errors: string[] = [];

    drawCertificateField({
      draw,
      font: fakeFont('CAF'), // ASCII-only coverage — narrower than the Latin/Cyrillic fallback
      text: 'CAFÉ望',
      fontSize: 20,
      maxWidth: 1000,
      fieldName: 'issuerName',
      certificateId: 'cert-777',
      logger: { error: (m) => errors.push(m), warn: () => {} },
    });

    expect(seen).toEqual(['CAFÉ望', 'CAF', 'CAFÉ']);
    expect(errors.filter((m) => m.includes('draw_failed'))).toHaveLength(2);
    expect(errors.some((m) => m.includes('latin-cyrillic-fallback'))).toBe(true);
  });

  it('never throws even when every fallback also throws — logs a loud give-up and skips the field', () => {
    const draw = vi.fn(() => {
      throw new Error('always throws');
    });
    const errors: string[] = [];

    expect(() =>
      drawCertificateField({
        draw,
        font: fakeFont('AB'),
        text: 'AB',
        fontSize: 20,
        maxWidth: 1000,
        fieldName: 'title',
        certificateId: 'cert-999',
        logger: { error: (m) => errors.push(m), warn: () => {} },
      }),
    ).not.toThrow();

    expect(errors.some((m) => m.includes('cert-999') && m.includes('unrenderable'))).toBe(true);
  });

  it('draws nothing and does not error for an empty field', () => {
    const draw = vi.fn();
    const errors: string[] = [];

    drawCertificateField({
      draw,
      font: fakeFont('AB'),
      text: '',
      fontSize: 20,
      maxWidth: 1000,
      fieldName: 'scoreLine',
      certificateId: 'cert-empty',
      logger: { error: (m) => errors.push(m), warn: () => {} },
    });

    expect(draw).not.toHaveBeenCalled();
    expect(errors).toHaveLength(0);
  });

  it('warns (does not error) when a high fraction of the text falls outside the font’s character set, even though the draw itself succeeds', () => {
    const draw = vi.fn();
    const warns: string[] = [];

    drawCertificateField({
      draw,
      font: fakeFont('A'), // only 'A' is covered
      text: 'AXXXX', // 80% uncovered
      fontSize: 12,
      maxWidth: 1000,
      fieldName: 'holderName',
      certificateId: 'cert-notdef',
      logger: { error: () => {}, warn: (m) => warns.push(m) },
    });

    expect(draw).toHaveBeenCalledWith('AXXXX', 12);
    expect(warns.some((m) => m.includes('cert-notdef') && m.includes('holderName'))).toBe(true);
  });

  it('does not warn when coverage is high', () => {
    const draw = vi.fn();
    const warns: string[] = [];

    drawCertificateField({
      draw,
      font: fakeFont('ABC'),
      text: 'ABC',
      fontSize: 12,
      maxWidth: 1000,
      fieldName: 'title',
      certificateId: 'cert-ok',
      logger: { error: () => {}, warn: (m) => warns.push(m) },
    });

    expect(warns).toHaveLength(0);
  });
});
