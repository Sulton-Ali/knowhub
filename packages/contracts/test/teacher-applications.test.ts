import { describe, expect, it } from 'vitest';

import {
  applyTeacherRequestSchema,
  decideTeacherApplicationRequestSchema,
  meTeacherApplicationSchema,
  teacherApplicationSchema,
  teacherApplicationsQuerySchema,
} from '../src/index.js';

const userId = 'usr_01927e1a0000700080000000001a';
const applicationId = '01927e1a-0000-7000-8000-000000000040';
const subjectId = '01927e1a-0000-7000-8000-000000000041';
const applicant = { id: userId, displayName: 'Bekzod Yusupov' };

describe('applyTeacherRequestSchema', () => {
  const valid = {
    motivation: 'I want to share what I know about civil procedure.',
    credentials: 'LLM, 8 years practicing law.',
    subjectIds: [subjectId],
  };

  it('parses a well-formed application', () => {
    expect(applyTeacherRequestSchema.safeParse(valid).success).toBe(true);
  });

  it('rejects an empty motivation — NOT NULL restated as non-empty', () => {
    const parsed = applyTeacherRequestSchema.safeParse({ ...valid, motivation: '' });
    expect(parsed.success).toBe(false);
  });

  it('rejects a subjectIds array with zero entries', () => {
    const parsed = applyTeacherRequestSchema.safeParse({ ...valid, subjectIds: [] });
    expect(parsed.success).toBe(false);
  });

  it('rejects a non-uuid subject id', () => {
    const parsed = applyTeacherRequestSchema.safeParse({ ...valid, subjectIds: ['not-a-uuid'] });
    expect(parsed.success).toBe(false);
  });

  it('rejects an unknown field — no client-supplied status or reviewedBy', () => {
    const parsed = applyTeacherRequestSchema.safeParse({ ...valid, status: 'verified' });
    expect(parsed.success).toBe(false);
  });
});

describe('teacherApplicationSchema', () => {
  it('parses a pending application with no review yet', () => {
    const parsed = teacherApplicationSchema.safeParse({
      id: applicationId,
      userId,
      applicant,
      motivation: 'Motivation text',
      credentials: 'Credentials text',
      subjectIds: [subjectId],
      status: 'pending',
      reviewedBy: null,
      reviewedAt: null,
      reason: null,
      createdAt: '2026-08-29T09:00:00Z',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects status: none — not a reachable application status', () => {
    const parsed = teacherApplicationSchema.safeParse({
      id: applicationId,
      userId,
      applicant,
      motivation: 'Motivation text',
      credentials: 'Credentials text',
      subjectIds: [subjectId],
      status: 'none',
      reviewedBy: null,
      reviewedAt: null,
      reason: null,
      createdAt: '2026-08-29T09:00:00Z',
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects an application with no applicant summary — additive to userId, not optional', () => {
    const parsed = teacherApplicationSchema.safeParse({
      id: applicationId,
      userId,
      motivation: 'Motivation text',
      credentials: 'Credentials text',
      subjectIds: [subjectId],
      status: 'pending',
      reviewedBy: null,
      reviewedAt: null,
      reason: null,
      createdAt: '2026-08-29T09:00:00Z',
    });
    expect(parsed.success).toBe(false);
  });
});

describe('teacherApplicationsQuerySchema', () => {
  it('accepts an empty query', () => {
    expect(teacherApplicationsQuerySchema.safeParse({}).success).toBe(true);
  });

  it('accepts a status filter of pending', () => {
    expect(teacherApplicationsQuerySchema.safeParse({ status: 'pending' }).success).toBe(true);
  });
});

describe('decideTeacherApplicationRequestSchema', () => {
  it('accepts decision: approved with no reason', () => {
    const parsed = decideTeacherApplicationRequestSchema.safeParse({ decision: 'approved' });
    expect(parsed.success).toBe(true);
  });

  it('rejects decision: approved carrying a reason field — structurally not part of that branch', () => {
    const parsed = decideTeacherApplicationRequestSchema.safeParse({
      decision: 'approved',
      reason: 'not needed here',
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects decision: rejected with no reason', () => {
    const parsed = decideTeacherApplicationRequestSchema.safeParse({ decision: 'rejected' });
    expect(parsed.success).toBe(false);
  });

  it('rejects decision: rejected with a reason under 10 characters', () => {
    const parsed = decideTeacherApplicationRequestSchema.safeParse({
      decision: 'rejected',
      reason: 'too short',
    });
    expect(parsed.success).toBe(false);
  });

  it('parses decision: rejected with a qualifying reason', () => {
    const parsed = decideTeacherApplicationRequestSchema.safeParse({
      decision: 'rejected',
      reason: 'Credentials could not be verified',
    });
    expect(parsed.success).toBe(true);
  });
});

describe('meTeacherApplicationSchema', () => {
  it('parses a pending application with no review yet', () => {
    const parsed = meTeacherApplicationSchema.safeParse({
      id: applicationId,
      status: 'pending',
      reason: null,
      createdAt: '2026-08-29T09:00:00Z',
      reviewedAt: null,
    });
    expect(parsed.success).toBe(true);
  });

  it('parses a rejected application carrying its reason', () => {
    const parsed = meTeacherApplicationSchema.safeParse({
      id: applicationId,
      status: 'rejected',
      reason: 'Credentials could not be verified against the provided institution.',
      createdAt: '2026-08-29T09:00:00Z',
      reviewedAt: '2026-08-29T10:00:00Z',
    });
    expect(parsed.success).toBe(true);
  });

  it("carries id — needed to correlate an application.rejected/approved notification's applicationId against the caller's current LATEST application", () => {
    const parsed = meTeacherApplicationSchema.safeParse({
      id: applicationId,
      status: 'pending',
      reason: null,
      createdAt: '2026-08-29T09:00:00Z',
      reviewedAt: null,
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data).toHaveProperty('id', applicationId);
  });

  it('drops fields the applicant already knows — motivation/credentials/subjectIds/userId are not part of this shape', () => {
    const parsed = meTeacherApplicationSchema.safeParse({
      id: applicationId,
      status: 'pending',
      reason: null,
      createdAt: '2026-08-29T09:00:00Z',
      reviewedAt: null,
      motivation: 'I want to teach.',
      credentials: 'MSc',
      subjectIds: [subjectId],
      userId,
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data).not.toHaveProperty('motivation');
    expect(parsed.data).not.toHaveProperty('credentials');
    expect(parsed.data).not.toHaveProperty('subjectIds');
    expect(parsed.data).not.toHaveProperty('userId');
  });

  it('rejects status: none — not a reachable application status', () => {
    const parsed = meTeacherApplicationSchema.safeParse({
      id: applicationId,
      status: 'none',
      reason: null,
      createdAt: '2026-08-29T09:00:00Z',
      reviewedAt: null,
    });
    expect(parsed.success).toBe(false);
  });
});
