import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Vendored Noto Sans TTFs (Regular + Bold), Cyrillic + Latin coverage for uz/ru/en holder
 * names (this task's own instructions — never pdf-lib's built-in standard fonts, which
 * are Latin-only and cannot render a Cyrillic name at all).
 *
 * Read from disk once per process, not per render — `fs.readFileSync` on a ~550 KB file
 * is cheap relative to the PDF build itself, but there is no reason to repeat it per job.
 */
let regularBytesCache: Buffer | undefined;
let boldBytesCache: Buffer | undefined;

export function loadCertificateFontRegular(): Buffer {
  regularBytesCache ??= readFileSync(join(__dirname, 'fonts', 'NotoSans-Regular.ttf'));
  return regularBytesCache;
}

export function loadCertificateFontBold(): Buffer {
  boldBytesCache ??= readFileSync(join(__dirname, 'fonts', 'NotoSans-Bold.ttf'));
  return boldBytesCache;
}
