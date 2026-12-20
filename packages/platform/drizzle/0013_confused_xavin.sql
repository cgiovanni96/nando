CREATE TABLE "doc" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"space_id" uuid,
	"owner_type" text,
	"owner_id" uuid,
	"content" jsonb NOT NULL,
	"schema_version" integer NOT NULL,
	"sensitivity" text DEFAULT 'personal' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "doc_kind_check" CHECK (("doc"."kind" = 'page' and "doc"."owner_type" is null and "doc"."owner_id" is null)
        or ("doc"."kind" = 'note' and "doc"."space_id" is null and "doc"."owner_id" is not null
          and "doc"."owner_type" is not null and "doc"."owner_type" in ('task', 'space'))),
	CONSTRAINT "doc_sensitivity_check" CHECK ("doc"."sensitivity" in ('personal', 'sensitive', 'restricted'))
);
--> statement-breakpoint
CREATE INDEX "doc_space_id_idx" ON "doc" USING btree ("space_id");--> statement-breakpoint
CREATE INDEX "doc_deleted_at_idx" ON "doc" USING btree ("deleted_at");--> statement-breakpoint
CREATE UNIQUE INDEX "doc_note_owner_idx" ON "doc" USING btree ("owner_type","owner_id") WHERE "doc"."kind" = 'note' and "doc"."deleted_at" is null;