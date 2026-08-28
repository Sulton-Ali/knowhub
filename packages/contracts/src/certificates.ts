import { z } from 'zod';

import { cursorPaginationMetaSchema } from './cursor-pagination.js';

/**
 * Certificate read/action shapes (docs/05-API.md § Certificates; docs/04-DATA-MODEL.md
 * § 8 — Scoring, badges, certificates).
 *
 * Every field below comes from a `*_snapshot` (or plain) column on `certificates` — the
 * point of a snapshot is that a certificate renders exactly what was true at issue time,
 * even if the holder, teacher or test are later renamed or deleted (`04-DATA-MODEL.md`
 * § 8). `templateId`, `issuedBy` and `pdfMediaId` are internal wiring with no read-side
 * purpose (the download endpoint is keyed by certificate id, not media id) and are left
 * out of these read shapes.
 *
 * Out of scope for this task (blocked on owner answers): `POST /certificates` (manual
 * issue), any teacher badge-award endpoint, certificate-template admin endpoints.
 */

/** One of the caller's own certificates (`GET /me/certificates`), any status. */
export const certificateSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  testId: z.uuid().nullable(),
  attemptId: z.uuid().nullable(),
  holderName: z.string(),
  title: z.string(), // certificates.title_snapshot
  issuerName: z.string(),
  scorePercent: z.number().min(0).max(100).nullable(),
  issuedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime().nullable(),
  revokedAt: z.iso.datetime().nullable(),
  revocationReason: z.string().nullable(),
  verificationCount: z.number().int().nonnegative(),
});
export type Certificate = z.infer<typeof certificateSchema>;

/** `GET /me/certificates` query — cursor pagination only, never `page`/`offset`. */
export const meCertificatesQuerySchema = z.object({
  limit: z.coerce.number().int().optional(),
  cursor: z.string().optional(),
});
export type MeCertificatesQuery = z.infer<typeof meCertificatesQuerySchema>;

export const meCertificatesResponseSchema = z.object({
  data: z.array(certificateSchema),
  meta: cursorPaginationMetaSchema,
});
export type MeCertificatesResponse = z.infer<typeof meCertificatesResponseSchema>;

/**
 * `GET /certificates/verify/{code}` — public, unauthenticated, deliberately minimal
 * (docs/05-API.md § Certificates). The shape is pinned by the JSON example in the doc, so
 * this is `strictObject`: an accidental extra field (e.g. `testId`, `attemptId`, or
 * anything not on the documented wire example) fails schema parsing, not just review —
 * the same posture `attempts.ts` takes on its answer-secrecy-critical shapes.
 *
 * A revoked certificate is still `200`, with `valid: false` and `revokedAt` set — never a
 * `404` variant. A code that was never issued (a typo) is the one case that *is*
 * `404 NOT_FOUND`; this schema only describes the found case.
 */
export const verifyCertificateResponseSchema = z.strictObject({
  code: z.string(),
  valid: z.boolean(),
  holderName: z.string(),
  title: z.string(),
  issuerName: z.string(),
  scorePercent: z.number().min(0).max(100).nullable(),
  issuedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime().nullable(),
  revokedAt: z.iso.datetime().nullable(),
});
export type VerifyCertificateResponse = z.infer<typeof verifyCertificateResponseSchema>;

/**
 * `POST /certificates/{id}/revoke` — teacher (issuer) or moderator, `reason` required
 * (docs/05-API.md § Certificates). The doc does not specify a response body for this
 * endpoint, so none is defined here — only the request shape it pins.
 */
export const revokeCertificateRequestSchema = z.strictObject({
  reason: z.string().min(1),
});
export type RevokeCertificateRequest = z.infer<typeof revokeCertificateRequestSchema>;
