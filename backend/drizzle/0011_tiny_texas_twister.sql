ALTER TABLE "short_answer_keys" ADD COLUMN "answer_text" text;--> statement-breakpoint
ALTER TABLE "attempt_question_answer_keys" ADD COLUMN "answer_text" text NOT NULL;--> statement-breakpoint
ALTER TABLE "attempt_questions" ADD COLUMN "prompt" text NOT NULL;