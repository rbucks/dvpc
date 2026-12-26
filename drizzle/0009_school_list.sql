CREATE TABLE "school_options" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"sort_order" integer NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "school_options_name_uq" ON "school_options" USING btree (lower("name"));--> statement-breakpoint
INSERT INTO "school_options" ("id", "name", "sort_order") VALUES ('school_4cd', '4CD (Contra Costa Community College District)', 1);