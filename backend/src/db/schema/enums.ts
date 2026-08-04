import { pgEnum } from 'drizzle-orm/pg-core';

/** PostgreSQL enum types — see docs/04-DATA-MODEL.md § Enum types. */

export const localeCodeEnum = pgEnum('locale_code', ['uz', 'ru', 'en']);

export const userRoleEnum = pgEnum('user_role', ['student', 'teacher', 'moderator', 'super_admin']);

export const accountStatusEnum = pgEnum('account_status', ['active', 'suspended', 'deleted']);

export const verificationStatusEnum = pgEnum('verification_status', [
  'none',
  'pending',
  'verified',
  'rejected',
]);

export const contentTypeEnum = pgEnum('content_type', ['post', 'video', 'photo_gallery']);

export const contentStatusEnum = pgEnum('content_status', [
  'draft',
  'in_review',
  'published',
  'rejected',
  'archived',
]);

export const videoProviderEnum = pgEnum('video_provider', ['youtube', 'vimeo', 'self_hosted']);

export const libraryItemTypeEnum = pgEnum('library_item_type', [
  'book',
  'article',
  'law',
  'norm',
  'post',
  'video',
  'course',
  'other',
]);

export const mediaStatusEnum = pgEnum('media_status', ['pending', 'ready', 'failed']);

export const questionTypeEnum = pgEnum('question_type', [
  'single_choice',
  'multi_choice',
  'true_false',
  'short_answer',
]);

export const difficultyEnum = pgEnum('difficulty', ['easy', 'medium', 'hard']);

export const attemptStatusEnum = pgEnum('attempt_status', [
  'in_progress',
  'submitted',
  'expired',
  'abandoned',
]);

export const answerRevealEnum = pgEnum('answer_reveal', [
  'never',
  'after_submit',
  'after_test_closes',
]);

export const badgeKindEnum = pgEnum('badge_kind', ['automatic', 'manual']);

export const pointSourceEnum = pgEnum('point_source', [
  'test_attempt',
  'badge',
  'path_completion',
  'manual_grant',
  'penalty',
]);

export const pathItemTypeEnum = pgEnum('path_item_type', ['content', 'test']);

export const moderationDecisionEnum = pgEnum('moderation_decision', [
  'approved',
  'rejected',
  'changes_requested',
]);

export const reportStatusEnum = pgEnum('report_status', ['open', 'resolved', 'dismissed']);

export const accessLevelEnum = pgEnum('access_level', ['public', 'registered', 'paid']);

export const entitlementSourceEnum = pgEnum('entitlement_source', [
  'purchase',
  'grant',
  'subscription',
]);

export const searchEntityEnum = pgEnum('search_entity', [
  'content',
  'library',
  'test',
  'path',
  'teacher',
]);

export const searchOpEnum = pgEnum('search_op', ['upsert', 'delete']);
