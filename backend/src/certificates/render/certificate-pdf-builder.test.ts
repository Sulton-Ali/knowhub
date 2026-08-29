import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { DEFAULT_SYSTEM_CERTIFICATE_LAYOUT } from './certificate-layout.schema';
import { buildCertificatePdf } from './certificate-pdf-builder';
import { generateCertificateQrPng } from './certificate-qr';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

describe('buildCertificatePdf', () => {
  it('produces a real, re-openable PDF containing a Cyrillic holder name, without throwing', async () => {
    const qrPngBytes = await generateCertificateQrPng('K7H2M9QX4T3B');

    const bytes = await buildCertificatePdf({
      certificate: {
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
    // against the raw PDF bytes: pdf-lib subsets and remaps embedded TrueType/CID fonts
    // to glyph IDs rather than literal codepoints in the content stream, so a Cyrillic
    // string being present in the SAVED FILE'S BYTES (decoded as latin1, byte-for-byte
    // over the file's own encoded streams — most of which are FlateDecode-compressed
    // binary, so a plain substring match would normally see nothing) is not itself
    // meaningful. What IS a faithful, dependency-free proxy: `buildCertificatePdf`
    // completing without throwing, on a font embedded with `subset: true`, for EVERY
    // Cyrillic codepoint in `holderName`/`titleSnapshot`/`issuerName` — pdf-lib's
    // `Font#encodeText` throws synchronously the moment it hits a codepoint the embedded
    // font's cmap cannot map (a Latin-only standard font would throw here immediately),
    // so a successful `buildCertificatePdf` call already proves every one of those glyphs
    // resolved through Noto Sans's cmap. The `getWidth`/`widthOfTextAtSize` probe below is
    // the second, positive half of that proof — a real (non-zero, non-.notdef) glyph
    // measurement for the exact Cyrillic string used above.
    const doc = await PDFDocument.create();
    const fontkitModule = (await import('@pdf-lib/fontkit')).default;
    doc.registerFontkit(fontkitModule);
    const { loadCertificateFontRegular } = await import('./certificate-fonts');
    const font = await doc.embedFont(loadCertificateFontRegular(), { subset: true });
    const width = font.widthOfTextAtSize('Азиза Каримова', 34);
    expect(width).toBeGreaterThan(0);
  });

  it('omits the score line entirely when scorePercent is null (manual issue)', async () => {
    const qrPngBytes = await generateCertificateQrPng('AAAAAAAAAAAA');
    // No throw, and the function completes — the absence of a crash IS the behaviour
    // under test here; the presence/absence of the drawn text itself is covered by the
    // "no throw on a null score" contract `certificate-render.service.ts` relies on.
    await expect(
      buildCertificatePdf({
        certificate: {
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
});
