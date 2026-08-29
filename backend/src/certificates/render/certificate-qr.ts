import QRCode from 'qrcode';

import { certificateVerifyUrl } from './certificate-render.constants';

/**
 * PNG bytes for the QR embedded in a certificate PDF, encoding
 * `https://knowhub.app/verify/{code}` (docs/03-ARCHITECTURE.md § 5). A standalone
 * function — not a class — so a unit test can decode the PNG and assert the exact URL
 * without going anywhere near pdf-lib or a database.
 */
export async function generateCertificateQrPng(code: string): Promise<Buffer> {
  return QRCode.toBuffer(certificateVerifyUrl(code), {
    type: 'png',
    errorCorrectionLevel: 'M',
    // ISO/IEC 18004's own default quiet zone is 4 modules, not 1 (T8 fix-pass MINOR 8) —
    // too thin a border risks a scanner misreading the QR against a busy background
    // (a certificate's border/decoration sits right next to it).
    margin: 4,
    width: 400,
  });
}
