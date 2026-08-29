ALTER TABLE "certificates" ADD COLUMN "render_failure_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "certificates" ADD COLUMN "last_render_error" text;