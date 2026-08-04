import { describe, expect, it } from 'vitest';

import {
  accessLevelEnum,
  accountStatusEnum,
  answerRevealEnum,
  attemptStatusEnum,
  badgeKindEnum,
  contentStatusEnum,
  contentTypeEnum,
  difficultyEnum,
  entitlementSourceEnum,
  libraryItemTypeEnum,
  localeCodeEnum,
  mediaStatusEnum,
  moderationDecisionEnum,
  pathItemTypeEnum,
  pointSourceEnum,
  questionTypeEnum,
  reportStatusEnum,
  searchEntityEnum,
  searchOpEnum,
  userRoleEnum,
  verificationStatusEnum,
  videoProviderEnum,
} from './enums';

const EXPECTED_ENUMS: { pgName: string; values: readonly string[] }[] = [
  { pgName: 'locale_code', values: ['uz', 'ru', 'en'] },
  {
    pgName: 'user_role',
    values: ['student', 'teacher', 'moderator', 'super_admin'],
  },
  { pgName: 'account_status', values: ['active', 'suspended', 'deleted'] },
  {
    pgName: 'verification_status',
    values: ['none', 'pending', 'verified', 'rejected'],
  },
  { pgName: 'content_type', values: ['post', 'video', 'photo_gallery'] },
  {
    pgName: 'content_status',
    values: ['draft', 'in_review', 'published', 'rejected', 'archived'],
  },
  { pgName: 'video_provider', values: ['youtube', 'vimeo', 'self_hosted'] },
  {
    pgName: 'library_item_type',
    values: ['book', 'article', 'law', 'norm', 'post', 'video', 'course', 'other'],
  },
  { pgName: 'media_status', values: ['pending', 'ready', 'failed'] },
  {
    pgName: 'question_type',
    values: ['single_choice', 'multi_choice', 'true_false', 'short_answer'],
  },
  { pgName: 'difficulty', values: ['easy', 'medium', 'hard'] },
  {
    pgName: 'attempt_status',
    values: ['in_progress', 'submitted', 'expired', 'abandoned'],
  },
  {
    pgName: 'answer_reveal',
    values: ['never', 'after_submit', 'after_test_closes'],
  },
  { pgName: 'badge_kind', values: ['automatic', 'manual'] },
  {
    pgName: 'point_source',
    values: ['test_attempt', 'badge', 'path_completion', 'manual_grant', 'penalty'],
  },
  { pgName: 'path_item_type', values: ['content', 'test'] },
  {
    pgName: 'moderation_decision',
    values: ['approved', 'rejected', 'changes_requested'],
  },
  { pgName: 'report_status', values: ['open', 'resolved', 'dismissed'] },
  { pgName: 'access_level', values: ['public', 'registered', 'paid'] },
  {
    pgName: 'entitlement_source',
    values: ['purchase', 'grant', 'subscription'],
  },
  {
    pgName: 'search_entity',
    values: ['content', 'library', 'test', 'path', 'teacher'],
  },
  { pgName: 'search_op', values: ['upsert', 'delete'] },
];

const drizzleEnums = [
  localeCodeEnum,
  userRoleEnum,
  accountStatusEnum,
  verificationStatusEnum,
  contentTypeEnum,
  contentStatusEnum,
  videoProviderEnum,
  libraryItemTypeEnum,
  mediaStatusEnum,
  questionTypeEnum,
  difficultyEnum,
  attemptStatusEnum,
  answerRevealEnum,
  badgeKindEnum,
  pointSourceEnum,
  pathItemTypeEnum,
  moderationDecisionEnum,
  reportStatusEnum,
  accessLevelEnum,
  entitlementSourceEnum,
  searchEntityEnum,
  searchOpEnum,
];

describe('PostgreSQL enum schema', () => {
  it('declares every enum from docs/04-DATA-MODEL.md § Enum types', () => {
    expect(drizzleEnums).toHaveLength(EXPECTED_ENUMS.length);

    for (const expected of EXPECTED_ENUMS) {
      const match = drizzleEnums.find((item) => item.enumName === expected.pgName);
      expect(match, `missing pgEnum ${expected.pgName}`).toBeDefined();
      expect(match!.enumValues).toEqual([...expected.values]);
    }
  });
});
