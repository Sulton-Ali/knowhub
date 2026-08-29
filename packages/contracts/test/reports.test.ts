import { describe, expect, it } from 'vitest';

import {
  createReportRequestSchema,
  reportSchema,
  reportsQuerySchema,
  resolveReportRequestSchema,
} from '../src/index.js';

const reportId = '01927e1a-0000-7000-8000-000000000050';
const targetId = '01927e1a-0000-7000-8000-000000000051';
const reporterId = 'usr_01927e1a0000700080000000001a';
const moderatorId = 'usr_01927e1a0000700080000000001b';

describe('createReportRequestSchema', () => {
  it('parses a report with just a reason', () => {
    const parsed = createReportRequestSchema.safeParse({
      targetType: 'content',
      targetId,
      reason: 'Plagiarised from another source',
    });
    expect(parsed.success).toBe(true);
  });

  it('parses a report with optional details', () => {
    const parsed = createReportRequestSchema.safeParse({
      targetType: 'library_item',
      targetId,
      reason: 'Broken link',
      details: 'Returns a 404 as of today',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects an empty reason', () => {
    const parsed = createReportRequestSchema.safeParse({
      targetType: 'test',
      targetId,
      reason: '',
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects a targetType outside the moderation-queue four', () => {
    const parsed = createReportRequestSchema.safeParse({
      targetType: 'teacher_application',
      targetId,
      reason: 'Spam profile',
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects an unknown field — no client-supplied status', () => {
    const parsed = createReportRequestSchema.safeParse({
      targetType: 'path',
      targetId,
      reason: 'Inaccurate content',
      status: 'resolved',
    });
    expect(parsed.success).toBe(false);
  });
});

describe('reportSchema', () => {
  it('parses an open report with a live reporter', () => {
    const parsed = reportSchema.safeParse({
      id: reportId,
      reporterId,
      targetType: 'content',
      targetId,
      reason: 'Inappropriate language',
      details: null,
      status: 'open',
      resolvedBy: null,
      resolvedAt: null,
      createdAt: '2026-08-29T11:00:00Z',
    });
    expect(parsed.success).toBe(true);
  });

  it('parses a resolved report with a null reporterId — the reporter account was deleted', () => {
    const parsed = reportSchema.safeParse({
      id: reportId,
      reporterId: null,
      targetType: 'content',
      targetId,
      reason: 'Inappropriate language',
      details: null,
      status: 'resolved',
      resolvedBy: moderatorId,
      resolvedAt: '2026-08-29T12:00:00Z',
      createdAt: '2026-08-29T11:00:00Z',
    });
    expect(parsed.success).toBe(true);
  });
});

describe('reportsQuerySchema', () => {
  it('accepts an empty query', () => {
    expect(reportsQuerySchema.safeParse({}).success).toBe(true);
  });

  it('accepts status and targetType filters together', () => {
    const parsed = reportsQuerySchema.safeParse({ status: 'open', targetType: 'test' });
    expect(parsed.success).toBe(true);
  });
});

describe('resolveReportRequestSchema', () => {
  it('parses status: resolved', () => {
    expect(resolveReportRequestSchema.safeParse({ status: 'resolved' }).success).toBe(true);
  });

  it('parses status: dismissed', () => {
    expect(resolveReportRequestSchema.safeParse({ status: 'dismissed' }).success).toBe(true);
  });

  it('rejects status: open — this endpoint never sets a report back to open', () => {
    expect(resolveReportRequestSchema.safeParse({ status: 'open' }).success).toBe(false);
  });

  it('rejects an unknown field — no note column exists to carry one', () => {
    const parsed = resolveReportRequestSchema.safeParse({ status: 'resolved', note: 'handled' });
    expect(parsed.success).toBe(false);
  });
});
