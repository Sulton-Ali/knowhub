import { describe, expect, it } from 'vitest';

import {
  moderationApproveRequestSchema,
  moderationQueueItemSchema,
  moderationQueueQuerySchema,
  moderationQueueResponseSchema,
  moderationRejectRequestSchema,
  moderationReviewSchema,
} from '../src/index.js';

const targetId = '01927e1a-0000-7000-8000-000000000030';
const reviewId = '01927e1a-0000-7000-8000-000000000031';
const reviewerId = 'usr_01927e1a0000700080000000001c';

describe('moderationQueueItemSchema', () => {
  const validItem = {
    targetType: 'content' as const,
    targetId,
    title: 'Introduction to Contract Law',
    locale: 'uz',
    authorId: 'usr_01927e1a0000700080000000001a',
    author: { id: 'usr_01927e1a0000700080000000001a', displayName: 'Aziza Karimova' },
    submittedAt: '2026-08-29T10:00:00Z',
    revisionNo: null,
  };

  it('parses a first-time-submission row with no prior revision', () => {
    const parsed = moderationQueueItemSchema.safeParse(validItem);
    expect(parsed.success).toBe(true);
  });

  it('parses a resubmission row carrying a revisionNo', () => {
    const parsed = moderationQueueItemSchema.safeParse({ ...validItem, revisionNo: 2 });
    expect(parsed.success).toBe(true);
  });

  it('rejects targetType outside the four unified tables', () => {
    const parsed = moderationQueueItemSchema.safeParse({
      ...validItem,
      targetType: 'teacher_application',
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects a row with no author summary — additive to authorId, not optional', () => {
    const withoutAuthor = { ...validItem } as Record<string, unknown>;
    delete withoutAuthor.author;
    const parsed = moderationQueueItemSchema.safeParse(withoutAuthor);
    expect(parsed.success).toBe(false);
  });
});

describe('moderationQueueQuerySchema', () => {
  it('accepts an empty query — targetType filter is optional', () => {
    const parsed = moderationQueueQuerySchema.safeParse({});
    expect(parsed.success).toBe(true);
  });

  it('accepts a targetType filter of test', () => {
    const parsed = moderationQueueQuerySchema.safeParse({ targetType: 'test' });
    expect(parsed.success).toBe(true);
  });
});

describe('moderationQueueResponseSchema', () => {
  it('parses the standard { data, meta } collection envelope', () => {
    const parsed = moderationQueueResponseSchema.safeParse({ data: [], meta: { hasMore: false } });
    expect(parsed.success).toBe(true);
  });
});

describe('moderationApproveRequestSchema', () => {
  it('accepts an empty body', () => {
    const parsed = moderationApproveRequestSchema.safeParse({});
    expect(parsed.success).toBe(true);
  });

  it('rejects an unexpected field — strict, no accidental payload', () => {
    const parsed = moderationApproveRequestSchema.safeParse({ note: 'looks good' });
    expect(parsed.success).toBe(false);
  });
});

describe('moderationRejectRequestSchema', () => {
  it('parses a body with a 10-char reason', () => {
    const parsed = moderationRejectRequestSchema.safeParse({ reason: '1234567890' });
    expect(parsed.success).toBe(true);
  });

  it('defaults decision to rejected when omitted', () => {
    const parsed = moderationRejectRequestSchema.parse({ reason: '1234567890' });
    expect(parsed.decision).toBe('rejected');
  });

  it('accepts decision: changes_requested with the same reason floor', () => {
    const parsed = moderationRejectRequestSchema.safeParse({
      reason: 'Please cite your sources',
      decision: 'changes_requested',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a 9-char reason — one below the rejection_needs_reason floor', () => {
    const parsed = moderationRejectRequestSchema.safeParse({ reason: '123456789' });
    expect(parsed.success).toBe(false);
  });

  it('rejects a reason that is only whitespace padding to 10 raw characters', () => {
    // `trim()` runs before `.min(10)` — "   ab   " trims to 2 chars and must fail, the
    // same way `rejection_needs_reason`'s `length(trim(reason)) >= 10` would reject it.
    const parsed = moderationRejectRequestSchema.safeParse({ reason: '   ab   ' });
    expect(parsed.success).toBe(false);
  });

  it('rejects an unrecognised decision value', () => {
    const parsed = moderationRejectRequestSchema.safeParse({
      reason: '1234567890',
      decision: 'approved',
    });
    expect(parsed.success).toBe(false);
  });
});

describe('moderationReviewSchema', () => {
  it('parses an approved review with a null reason', () => {
    const parsed = moderationReviewSchema.safeParse({
      id: reviewId,
      targetType: 'library_item',
      targetId,
      revisionNo: 1,
      reviewerId,
      decision: 'approved',
      reason: null,
      createdAt: '2026-08-29T10:05:00Z',
    });
    expect(parsed.success).toBe(true);
  });

  it('parses a changes_requested review', () => {
    const parsed = moderationReviewSchema.safeParse({
      id: reviewId,
      targetType: 'path',
      targetId,
      revisionNo: null,
      reviewerId,
      decision: 'changes_requested',
      reason: 'Add at least one required test item',
      createdAt: '2026-08-29T10:05:00Z',
    });
    expect(parsed.success).toBe(true);
  });
});
