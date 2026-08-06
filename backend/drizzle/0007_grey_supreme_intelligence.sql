CREATE TABLE "library_item_translations" (
	"library_item_id" uuid NOT NULL,
	"locale" "locale_code" NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"title_norm" text GENERATED ALWAYS AS (lower(kh_unaccent("title"))) STORED,
	CONSTRAINT "library_item_translations_library_item_id_locale_pk" PRIMARY KEY("library_item_id","locale")
);
--> statement-breakpoint
CREATE TABLE "library_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submitted_by" text NOT NULL,
	"category_id" uuid NOT NULL,
	"item_type" "library_item_type" NOT NULL,
	"url" text NOT NULL,
	"url_hash" text NOT NULL,
	"source_name" text,
	"author_name" text,
	"published_year" smallint,
	"content_locale" "locale_code",
	"status" "content_status" DEFAULT 'in_review' NOT NULL,
	"last_checked_at" timestamp with time zone,
	"is_reachable" boolean,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "search_outbox" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"entity" "search_entity" NOT NULL,
	"entity_id" uuid NOT NULL,
	"locale" "locale_code",
	"op" "search_op" NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "library_item_translations" ADD CONSTRAINT "library_item_translations_library_item_id_library_items_id_fk" FOREIGN KEY ("library_item_id") REFERENCES "public"."library_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_items" ADD CONSTRAINT "library_items_submitted_by_auth_user_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."auth_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_items" ADD CONSTRAINT "library_items_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "library_tr_trgm" ON "library_item_translations" USING gin ("title_norm" gin_trgm_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "library_url_unique" ON "library_items" USING btree ("url_hash") WHERE "library_items"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "search_outbox_drain" ON "search_outbox" USING btree ("id");--> statement-breakpoint
CREATE INDEX "search_outbox_stuck" ON "search_outbox" USING btree ("attempts") WHERE "search_outbox"."attempts" >= 5;