CREATE TABLE "notification" (
	"id" uuid PRIMARY KEY NOT NULL,
	"request_id" uuid NOT NULL,
	"recipient_id" uuid NOT NULL,
	"dedup_key" text NOT NULL,
	"thread_key" text NOT NULL,
	"source" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"trigger" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"deep_link" text,
	"priority" text NOT NULL,
	"read_at" timestamp with time zone,
	"dismissed_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"resolution_reason" text,
	"superseded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_source_check" CHECK ("notification"."source" in ('tasks', 'habits', 'ai', 'system')),
	CONSTRAINT "notification_priority_check" CHECK ("notification"."priority" in ('low', 'normal', 'high')),
	CONSTRAINT "notification_reason_check" CHECK ("notification"."resolution_reason" is null or "notification"."resolution_reason" in ('completed', 'cancelled', 'skipped', 'superseded', 'rescheduled')),
	CONSTRAINT "notification_dismiss_read_check" CHECK ("notification"."dismissed_at" is null or "notification"."read_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "notification_settings" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"time_zone" text NOT NULL,
	"all_day_offset_minutes" integer DEFAULT 1440 NOT NULL,
	"timed_offset_minutes" integer DEFAULT 30 NOT NULL,
	"quiet_hours_start" text DEFAULT '22:00' NOT NULL,
	"quiet_hours_end" text DEFAULT '08:00' NOT NULL,
	"digest_enabled" boolean DEFAULT false NOT NULL,
	"digest_time" text DEFAULT '08:00' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_settings_offsets_check" CHECK ("notification_settings"."all_day_offset_minutes" between 0 and 10080 and "notification_settings"."timed_offset_minutes" between 0 and 10080)
);
--> statement-breakpoint
CREATE TABLE "scheduled_notification" (
	"id" uuid PRIMARY KEY NOT NULL,
	"request_id" uuid NOT NULL,
	"recipient_id" uuid NOT NULL,
	"dedup_key" text NOT NULL,
	"thread_key" text NOT NULL,
	"source" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"trigger" text NOT NULL,
	"trigger_at" timestamp with time zone NOT NULL,
	"time_zone" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"deep_link" text,
	"priority" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"fired_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"resolution_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scheduled_notification_source_check" CHECK ("scheduled_notification"."source" in ('tasks', 'habits', 'ai', 'system')),
	CONSTRAINT "scheduled_notification_priority_check" CHECK ("scheduled_notification"."priority" in ('low', 'normal', 'high')),
	CONSTRAINT "scheduled_notification_status_check" CHECK ("scheduled_notification"."status" in ('pending', 'fired', 'cancelled')),
	CONSTRAINT "scheduled_notification_reason_check" CHECK ("scheduled_notification"."resolution_reason" is null or "scheduled_notification"."resolution_reason" in ('completed', 'cancelled', 'skipped', 'superseded', 'rescheduled'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "notification_request_idx" ON "notification" USING btree ("recipient_id","request_id");--> statement-breakpoint
CREATE INDEX "notification_recipient_created_idx" ON "notification" USING btree ("recipient_id","created_at");--> statement-breakpoint
CREATE INDEX "notification_thread_idx" ON "notification" USING btree ("recipient_id","thread_key");--> statement-breakpoint
CREATE INDEX "notification_dedup_idx" ON "notification" USING btree ("recipient_id","dedup_key");--> statement-breakpoint
CREATE UNIQUE INDEX "scheduled_notification_request_idx" ON "scheduled_notification" USING btree ("recipient_id","request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "scheduled_notification_pending_dedup_idx" ON "scheduled_notification" USING btree ("recipient_id","dedup_key") WHERE "scheduled_notification"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "scheduled_notification_due_idx" ON "scheduled_notification" USING btree ("trigger_at") WHERE "scheduled_notification"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "scheduled_notification_thread_idx" ON "scheduled_notification" USING btree ("recipient_id","thread_key");