import { describe, expect, it } from 'vitest';

import {
  certificateSchema,
  manualIssueCertificateRequestSchema,
  meCertificatesResponseSchema,
  revokeCertificateRequestSchema,
  verifyCertificateResponseSchema,
} from '../src/index.js';

const certificateId = '01927e1a-0000-7000-8000-000000000030';
const testId = '01927e1a-0000-7000-8000-000000000031';
const attemptId = '01927e1a-0000-7000-8000-000000000032';

describe('verifyCertificateResponseSchema', () => {
  // Copied verbatim from docs/05-API.md § Certificates — GET /certificates/verify/{code}.
  const documentedExample = {
    code: 'K7H2M9QX4T3B',
    valid: true,
    holderName: 'Aziza Karimova',
    title: 'Constitutional Law — Foundations',
    issuerName: 'Prof. B. Rakhimov',
    scorePercent: 85.0,
    issuedAt: '2026-08-04T10:30:00Z',
    expiresAt: null,
    revokedAt: null,
  };

  it('parses the exact documented example JSON', () => {
    const parsed = verifyCertificateResponseSchema.safeParse(documentedExample);
    expect(parsed.success).toBe(true);
  });

  it('parses a revoked certificate — 200 with valid: false and revokedAt set, never a 404 variant', () => {
    const parsed = verifyCertificateResponseSchema.safeParse({
      ...documentedExample,
      valid: false,
      revokedAt: '2026-08-20T09:00:00Z',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects an extra field not on the documented wire shape', () => {
    const parsed = verifyCertificateResponseSchema.safeParse({
      ...documentedExample,
      attemptId,
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects a missing required field', () => {
    const withoutIssuerName: Record<string, unknown> = { ...documentedExample };
    delete withoutIssuerName['issuerName'];
    const parsed = verifyCertificateResponseSchema.safeParse(withoutIssuerName);
    expect(parsed.success).toBe(false);
  });
});

describe('certificateSchema and meCertificatesResponseSchema', () => {
  const validCertificate = {
    id: certificateId,
    code: 'K7H2M9QX4T3B',
    testId,
    attemptId,
    holderName: 'Aziza Karimova',
    title: 'Constitutional Law — Foundations',
    issuerName: 'Prof. B. Rakhimov',
    scorePercent: 85.0,
    issuedAt: '2026-08-04T10:30:00Z',
    expiresAt: null,
    revokedAt: null,
    revocationReason: null,
    verificationCount: 3,
  };

  it('parses an own-certificate row for GET /me/certificates', () => {
    const parsed = certificateSchema.safeParse(validCertificate);
    expect(parsed.success).toBe(true);
  });

  it('parses a revoked own-certificate row, revocationReason set', () => {
    const parsed = certificateSchema.safeParse({
      ...validCertificate,
      revokedAt: '2026-08-20T09:00:00Z',
      revocationReason: 'Issued in error',
    });
    expect(parsed.success).toBe(true);
  });

  it('parses testId/attemptId: null — the referenced test or attempt was later deleted', () => {
    const parsed = certificateSchema.safeParse({
      ...validCertificate,
      testId: null,
      attemptId: null,
    });
    expect(parsed.success).toBe(true);
  });

  it('parses the standard collection envelope for GET /me/certificates', () => {
    const parsed = meCertificatesResponseSchema.safeParse({
      data: [validCertificate],
      meta: { hasMore: false },
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a bare array — every collection uses the same envelope', () => {
    const parsed = meCertificatesResponseSchema.safeParse([validCertificate]);
    expect(parsed.success).toBe(false);
  });
});

describe('manualIssueCertificateRequestSchema', () => {
  const userId = '01927e1a-0000-7000-8000-000000000033';

  it('accepts a title at exactly the 200-character cap', () => {
    const parsed = manualIssueCertificateRequestSchema.safeParse({
      userId,
      title: 'A'.repeat(200),
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a title over the 200-character cap', () => {
    const parsed = manualIssueCertificateRequestSchema.safeParse({
      userId,
      title: 'A'.repeat(201),
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects an empty title', () => {
    const parsed = manualIssueCertificateRequestSchema.safeParse({ userId, title: '' });
    expect(parsed.success).toBe(false);
  });
});

describe('revokeCertificateRequestSchema', () => {
  it('accepts a non-empty reason', () => {
    const parsed = revokeCertificateRequestSchema.safeParse({ reason: 'Issued in error' });
    expect(parsed.success).toBe(true);
  });

  it('rejects an empty reason', () => {
    const parsed = revokeCertificateRequestSchema.safeParse({ reason: '' });
    expect(parsed.success).toBe(false);
  });

  it('rejects a missing reason', () => {
    const parsed = revokeCertificateRequestSchema.safeParse({});
    expect(parsed.success).toBe(false);
  });

  it('rejects unknown fields', () => {
    const parsed = revokeCertificateRequestSchema.safeParse({
      reason: 'Issued in error',
      certificateId,
    });
    expect(parsed.success).toBe(false);
  });
});
