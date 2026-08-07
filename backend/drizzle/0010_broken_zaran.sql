CREATE TABLE "attempt_question_answer_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"attempt_question_id" uuid NOT NULL,
	"match_mode" text NOT NULL,
	"answer_norm" text NOT NULL,
	CONSTRAINT "valid_mode" CHECK ("attempt_question_answer_keys"."match_mode" IN ('exact', 'contains', 'regex'))
);
--> statement-breakpoint
CREATE TABLE "attempt_question_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"attempt_question_id" uuid NOT NULL,
	"option_id" uuid NOT NULL,
	"sort_order" integer NOT NULL,
	"text" text NOT NULL,
	"is_correct" boolean NOT NULL,
	CONSTRAINT "attempt_question_options_attempt_question_id_option_id_unique" UNIQUE("attempt_question_id","option_id")
);
--> statement-breakpoint
ALTER TABLE "test_attempts" DROP CONSTRAINT "graded_has_score";--> statement-breakpoint
ALTER TABLE "attempt_question_answer_keys" ADD CONSTRAINT "attempt_question_answer_keys_attempt_question_id_attempt_questions_id_fk" FOREIGN KEY ("attempt_question_id") REFERENCES "public"."attempt_questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempt_question_options" ADD CONSTRAINT "attempt_question_options_attempt_question_id_attempt_questions_id_fk" FOREIGN KEY ("attempt_question_id") REFERENCES "public"."attempt_questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attempt_question_answer_keys_attempt_question_id" ON "attempt_question_answer_keys" USING btree ("attempt_question_id");--> statement-breakpoint
ALTER TABLE "test_attempts" ADD CONSTRAINT "graded_has_score" CHECK ("test_attempts"."status" NOT IN ('submitted'::attempt_status, 'expired'::attempt_status) OR ("test_attempts"."score_percent" IS NOT NULL AND "test_attempts"."passed" IS NOT NULL));