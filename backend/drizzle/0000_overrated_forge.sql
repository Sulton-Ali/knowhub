CREATE TYPE "public"."access_level" AS ENUM('public', 'registered', 'paid');--> statement-breakpoint
CREATE TYPE "public"."account_status" AS ENUM('active', 'suspended', 'deleted');--> statement-breakpoint
CREATE TYPE "public"."answer_reveal" AS ENUM('never', 'after_submit', 'after_test_closes');--> statement-breakpoint
CREATE TYPE "public"."attempt_status" AS ENUM('in_progress', 'submitted', 'expired', 'abandoned');--> statement-breakpoint
CREATE TYPE "public"."badge_kind" AS ENUM('automatic', 'manual');--> statement-breakpoint
CREATE TYPE "public"."content_status" AS ENUM('draft', 'in_review', 'published', 'rejected', 'archived');--> statement-breakpoint
CREATE TYPE "public"."content_type" AS ENUM('post', 'video', 'photo_gallery');--> statement-breakpoint
CREATE TYPE "public"."difficulty" AS ENUM('easy', 'medium', 'hard');--> statement-breakpoint
CREATE TYPE "public"."entitlement_source" AS ENUM('purchase', 'grant', 'subscription');--> statement-breakpoint
CREATE TYPE "public"."library_item_type" AS ENUM('book', 'article', 'law', 'norm', 'post', 'video', 'course', 'other');--> statement-breakpoint
CREATE TYPE "public"."locale_code" AS ENUM('uz', 'ru', 'en');--> statement-breakpoint
CREATE TYPE "public"."media_status" AS ENUM('pending', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."moderation_decision" AS ENUM('approved', 'rejected', 'changes_requested');--> statement-breakpoint
CREATE TYPE "public"."path_item_type" AS ENUM('content', 'test');--> statement-breakpoint
CREATE TYPE "public"."point_source" AS ENUM('test_attempt', 'badge', 'path_completion', 'manual_grant', 'penalty');--> statement-breakpoint
CREATE TYPE "public"."question_type" AS ENUM('single_choice', 'multi_choice', 'true_false', 'short_answer');--> statement-breakpoint
CREATE TYPE "public"."report_status" AS ENUM('open', 'resolved', 'dismissed');--> statement-breakpoint
CREATE TYPE "public"."search_entity" AS ENUM('content', 'library', 'test', 'path', 'teacher');--> statement-breakpoint
CREATE TYPE "public"."search_op" AS ENUM('upsert', 'delete');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('student', 'teacher', 'moderator', 'super_admin');--> statement-breakpoint
CREATE TYPE "public"."verification_status" AS ENUM('none', 'pending', 'verified', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."video_provider" AS ENUM('youtube', 'vimeo', 'self_hosted');